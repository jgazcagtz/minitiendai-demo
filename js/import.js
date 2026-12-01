// Import Feature for MiniTiendAI
// Handles Excel/CSV import with step-by-step guidance

// Import state
let importState = {
  currentStep: 1,
  totalSteps: 5,
  fileData: null,
  parsedData: null,
  validationResults: null,
  importPreview: null,
  importExecution: null
};

var _xlsxPromise = null;

function ensureXLSX() {
  if (typeof XLSX !== 'undefined') return Promise.resolve();
  if (!_xlsxPromise) {
    _xlsxPromise = new Promise(function (resolve, reject) {
      var script = document.createElement('script');
      script.src = 'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js';
      script.crossOrigin = 'anonymous';
      script.onload = function () { resolve(); };
      script.onerror = function () { reject(new Error('No se pudo cargar la librería de importación.')); };
      document.head.appendChild(script);
    });
  }
  return _xlsxPromise;
}

// Required columns for products
const REQUIRED_PRODUCT_COLUMNS = ['name', 'price'];
const OPTIONAL_PRODUCT_COLUMNS = [
  'description',
  'short_description',
  'category',
  'image_url',
  'available',
  'paypal_link',
  'mercadolibre_link',
  'seo_keywords',
  'stock',
  'variants'
];
const MAX_IMPORT_FILE_SIZE = 5 * 1024 * 1024;

function notifyImport(message, type) {
  var resolvedType = String(type || 'info');
  if (typeof showNotification === 'function') {
    showNotification(message, resolvedType);
    return;
  }
  if (typeof window !== 'undefined' && typeof window.toast === 'function') {
    window.toast(message, { type: resolvedType });
    return;
  }
  if (typeof console !== 'undefined' && console && console.info) {
    console.info(`[${resolvedType}] ${message}`);
  }
}

// Required columns for categories
const REQUIRED_CATEGORY_COLUMNS = ['name'];
const OPTIONAL_CATEGORY_COLUMNS = ['description', 'order'];

function cleanImportText(value, maxLength = 500) {
  if (value === undefined || value === null) return '';
  return String(value).trim().replace(/\s+/g, ' ').slice(0, maxLength);
}

function parseImportKeywords(value) {
  return cleanImportText(value, 300)
    .split(',')
    .map(keyword => keyword.trim())
    .filter(Boolean)
    .slice(0, 12);
}

function parseImportStock(value) {
  const raw = cleanImportText(value, 20);
  if (!raw) return null;
  const stock = Number.parseInt(raw, 10);
  return Number.isFinite(stock) && stock >= 0 ? stock : null;
}

function parseImportVariants(value) {
  const raw = cleanImportText(value, 500);
  if (!raw) return [];

  return raw
    .split(';')
    .map(group => {
      const separatorIndex = group.indexOf(':');
      if (separatorIndex === -1) return null;
      const name = cleanImportText(group.slice(0, separatorIndex), 40);
      const options = group
        .slice(separatorIndex + 1)
        .split('|')
        .map(option => cleanImportText(option, 40))
        .filter(Boolean)
        .slice(0, 10);

      return name && options.length ? { name, options } : null;
    })
    .filter(Boolean)
    .slice(0, 3);
}

function normalizeImportedImageUrl(value) {
  const candidate = cleanImportText(value, 500);
  if (!candidate) return '';
  try {
    const parsed = new URL(candidate);
    return parsed.protocol === 'https:' && !parsed.username && !parsed.password ? parsed.href : '';
  } catch {
    return '';
  }
}

function buildImportedProductData(productData, context) {
  const imageUrl = normalizeImportedImageUrl(productData.image_url);
  // Rows reaching execution already passed validateImportData; keep a safe
  // fallback that never turns garbage into a plausible price. The shared
  // parser keeps "10,5" consistent (10.5) between preview and write.
  const validation = (typeof globalThis !== 'undefined' && globalThis.MiniTiendAIImportValidation) || null;
  const parsedPrice = validation
    ? validation.parseImportPrice(productData.price)
    : (() => {
      const fallback = parseFloat(productData.price);
      return Number.isFinite(fallback) && fallback >= 0 ? fallback : null;
    })();
  const product = {
    storeId: context.storeId,
    name: cleanImportText(productData.name, 120),
    description: cleanImportText(productData.description, 800),
    shortDescription: cleanImportText(productData.short_description, 180),
    seoKeywords: parseImportKeywords(productData.seo_keywords),
    price: parsedPrice === null ? 0 : parsedPrice,
    categoryId: context.categoryId,
    imageUrl: imageUrl,
    image: imageUrl,
    paypalLink: cleanImportText(productData.paypal_link, 500),
    mercadolibreLink: cleanImportText(productData.mercadolibre_link, 500),
    available: context.available,
    userId: context.userId,
    ownerId: context.userId,
    createdAt: context.timestamp(),
    updatedAt: context.timestamp()
  };

  const stock = parseImportStock(productData.stock);
  const variants = parseImportVariants(productData.variants);
  if (stock !== null) product.stock = stock;
  if (variants.length) product.variants = variants;

  return product;
}

const IMPORT_ID_FIELDS = [...REQUIRED_PRODUCT_COLUMNS, ...OPTIONAL_PRODUCT_COLUMNS];

function stableImportHash(value) {
  const input = String(value || '');
  let primary = 0x811c9dc5;
  let secondary = 0x9e3779b9;

  for (let index = 0; index < input.length; index++) {
    const code = input.charCodeAt(index);
    primary = Math.imul(primary ^ code, 0x01000193);
    secondary = Math.imul(secondary ^ code, 0x85ebca6b);
  }

  return [primary, secondary]
    .map(hash => (hash >>> 0).toString(16).padStart(8, '0'))
    .join('');
}

function getImportCategoryKey(value) {
  return cleanImportText(value, 80).toLowerCase();
}

function getImportRowSignature(row) {
  return IMPORT_ID_FIELDS
    .map(field => `${field}:${cleanImportText(row[field], 1000)}`)
    .join('\u001f');
}

function buildImportIdentityPlan(rows, storeId) {
  const duplicateOccurrences = new Map();
  const categories = new Map();
  const products = rows.map((row, index) => {
    const signature = getImportRowSignature(row);
    const duplicateIndex = duplicateOccurrences.get(signature) || 0;
    duplicateOccurrences.set(signature, duplicateIndex + 1);

    const categoryName = cleanImportText(row.category, 80);
    const categoryKey = getImportCategoryKey(categoryName);
    if (categoryKey && !categories.has(categoryKey)) {
      categories.set(categoryKey, {
        id: `import-category-${stableImportHash(`${storeId}|${categoryKey}`)}`,
        key: categoryKey,
        name: categoryName
      });
    }

    return {
      categoryKey,
      displayName: cleanImportText(row.name, 120),
      duplicateIndex,
      id: `import-product-${stableImportHash(`${storeId}|${signature}|duplicate:${duplicateIndex}`)}-${String(index + 1).padStart(4, '0')}`,
      index,
      row
    };
  });

  const planKey = stableImportHash(`${storeId}|${products.map(product => product.id).join('|')}`);
  return { categories: [...categories.values()], key: planKey, products, storeId };
}

function createImportExecution(rows, storeId) {
  const identityPlan = buildImportIdentityPlan(rows, storeId);
  return {
    ...identityPlan,
    completedCategoryKeys: new Set(),
    completedProductIds: new Set(),
    failedCategories: new Map(),
    failedProducts: new Map(),
    lastError: '',
    status: 'idle'
  };
}

function ensureImportExecution(rows, storeId) {
  const nextPlan = buildImportIdentityPlan(rows, storeId);
  if (importState.importExecution?.key === nextPlan.key && importState.importExecution.storeId === storeId) {
    return importState.importExecution;
  }

  importState.importExecution = createImportExecution(rows, storeId);
  return importState.importExecution;
}

// Initialize import feature
function initializeImport() {
  // Ensure currentStore and currentUser are available
  if (typeof currentStore === 'undefined') {
    window.currentStore = null;
  }
  if (typeof currentUser === 'undefined') {
    window.currentUser = null;
  }

  // Wait for DOM to be ready
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', setupImportListeners);
  } else {
    setupImportListeners();
  }

  // BUG-023: Removed redundant setTimeout calls — DOMContentLoaded handler is sufficient
}

// Setup event listeners
function setupImportListeners() {
  // Open import modal - handle both button IDs
  const importBtn = document.getElementById('open-import-btn');
  const importModalBtn = document.getElementById('open-import-modal-btn');

  if (importBtn && !importBtn.hasAttribute('data-listener-added')) {
    importBtn.setAttribute('data-listener-added', 'true');
    importBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      openImportModal();
    });
  }

  if (importModalBtn && !importModalBtn.hasAttribute('data-listener-added')) {
    importModalBtn.setAttribute('data-listener-added', 'true');
    importModalBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      openImportModal();
    });
  }

  // Also handle onclick attributes
  document.querySelectorAll('[onclick*="showImportModal"]').forEach(btn => {
    if (!btn.hasAttribute('data-listener-added')) {
      btn.setAttribute('data-listener-added', 'true');
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        openImportModal();
      });
    }
  });

  // Step navigation - with duplicate listener prevention
  const nextStepBtns = document.querySelectorAll('.import-next-step');
  nextStepBtns.forEach(btn => {
    if (!btn.hasAttribute('data-step-listener')) {
      btn.setAttribute('data-step-listener', 'true');
      btn.addEventListener('click', () => nextStep());
    }
  });

  const prevStepBtns = document.querySelectorAll('.import-prev-step');
  prevStepBtns.forEach(btn => {
    if (!btn.hasAttribute('data-step-listener')) {
      btn.setAttribute('data-step-listener', 'true');
      btn.addEventListener('click', () => prevStep());
    }
  });

  // Download template
  const downloadTemplateBtn = document.getElementById('download-template-btn');
  if (downloadTemplateBtn && !downloadTemplateBtn.hasAttribute('data-listener-added')) {
    downloadTemplateBtn.setAttribute('data-listener-added', 'true');
    downloadTemplateBtn.addEventListener('click', downloadTemplate);
  }

  // File input
  const fileInput = document.getElementById('import-file-input');
  if (fileInput && !fileInput.hasAttribute('data-listener-added')) {
    fileInput.setAttribute('data-listener-added', 'true');
    fileInput.addEventListener('change', handleFileSelect);
  }

  // Drag and drop (guarded to prevent stacking from repeated setupImportListeners calls)
  const dropZone = document.getElementById('import-drop-zone');
  if (dropZone) {
    if (!dropZone.hasAttribute('data-drag-listener')) {
      dropZone.setAttribute('data-drag-listener', 'true');
      dropZone.addEventListener('dragover', handleDragOver);
      dropZone.addEventListener('drop', handleFileDrop);
      dropZone.addEventListener('dragleave', handleDragLeave);
    }

    // Make entire drop zone clickable to trigger file input
    if (!dropZone.hasAttribute('data-click-listener')) {
      dropZone.setAttribute('data-click-listener', 'true');
      dropZone.addEventListener('click', (e) => {
        // Don't trigger if clicking on the button itself (it has its own handler)
        if (e.target.tagName === 'BUTTON' || e.target.closest('button')) return;
        const fileInput = document.getElementById('import-file-input');
        if (fileInput) fileInput.click();
      });
      dropZone.style.cursor = 'pointer';
    }
  }

  // Close modal
  const closeImportBtn = document.getElementById('close-import-modal');
  if (closeImportBtn && !closeImportBtn.hasAttribute('data-listener-added')) {
    closeImportBtn.setAttribute('data-listener-added', 'true');
    closeImportBtn.addEventListener('click', closeImportModal);
  }

  // Import button
  const confirmImportBtn = document.getElementById('confirm-import-btn');
  if (confirmImportBtn && !confirmImportBtn.hasAttribute('data-listener-added')) {
    confirmImportBtn.setAttribute('data-listener-added', 'true');
    confirmImportBtn.addEventListener('click', confirmImport);
  }
}

// Open import modal
function openImportModal() {
  // Check for currentStore in multiple ways
  const store = window.currentStore || currentStore || null;

  if (!store) {
    notifyImport('Por favor selecciona una tienda primero', 'error');
    return;
  }

  const modal = document.getElementById('import-modal');
  if (modal) {
    if (typeof window.openModal === 'function') {
      window.openModal(modal, {
        initialFocus: '.close-modal',
        restoreFocus: document.activeElement
      });
    } else {
      modal.removeAttribute('hidden');
      modal.removeAttribute('inert');
      modal.classList.remove('hidden');
      modal.classList.add('show');
      modal.style.display = 'flex';
      modal.setAttribute('aria-hidden', 'false');
      document.body.style.overflow = 'hidden';
    }

    resetImportState();
    showStep(1);
  } else {
    console.error('Import modal not found in DOM');
    notifyImport('Error: Modal de importación no encontrado. Por favor recarga la página.', 'error');
  }
}

// Close import modal
function closeImportModal() {
  const modal = document.getElementById('import-modal');
  if (modal) {
    if (typeof window.closeModal === 'function') {
      window.closeModal(modal);
    } else {
      modal.classList.add('hidden');
      modal.classList.remove('show');
      modal.style.display = 'none';
      modal.setAttribute('aria-hidden', 'true');
      modal.setAttribute('inert', '');
      document.body.style.overflow = '';
    }
  }
  resetImportState();
}

// Reset import state
function resetImportState() {
  importState = {
    currentStep: 1,
    totalSteps: 5,
    fileData: null,
    parsedData: null,
    validationResults: null,
    importPreview: null,
    importExecution: null
  };

  // Reset file input
  const fileInput = document.getElementById('import-file-input');
  if (fileInput) {
    fileInput.value = '';
  }

  // Reset drop zone
  const dropZone = document.getElementById('import-drop-zone');
  if (dropZone) {
    dropZone.classList.remove('dragover');
  }
}

// Show specific step
function showStep(stepNumber) {
  importState.currentStep = stepNumber;

  // Hide all steps
  document.querySelectorAll('.import-step').forEach(step => {
    step.classList.remove('active');
  });

  // Show current step
  const currentStepEl = document.querySelector(`.import-step[data-step="${stepNumber}"]`);
  if (currentStepEl) {
    currentStepEl.classList.add('active');
  }

  // Update progress bar
  updateProgressBar();

  // Update navigation buttons
  updateNavigationButtons();
}

// Next step
function nextStep() {
  if (importState.currentStep < importState.totalSteps) {
    // Validate current step before proceeding
    if (validateCurrentStep()) {
      showStep(importState.currentStep + 1);
    }
  }
}

// Previous step
function prevStep() {
  if (importState.currentStep > 1) {
    showStep(importState.currentStep - 1);
  }
}

// Validate current step
function validateCurrentStep() {
  switch (importState.currentStep) {
    case 2: // File selection
      if (!importState.fileData) {
        showNotification('Por favor selecciona un archivo primero', 'error');
        return false;
      }
      return true;
    case 3: // Data preview
      if (!importState.parsedData || importState.parsedData.length === 0) {
        showNotification('No se pudo leer el archivo. Verifica el formato.', 'error');
        return false;
      }
      return true;
    case 4:
    { // Validation - show validation results in preview
      if (!importState.validationResults) {
        showNotification('Por favor procesa el archivo primero', 'error');
        return false;
      }
      // Copy preview to validation container
      const validationContainer = document.getElementById('import-validation-container');
      if (validationContainer) renderImportPreview(validationContainer, importState.validationResults);
      // Allow proceeding even with errors (user can review)
      return true;
    }
    default:
      return true;
  }
}

// Update progress bar
function updateProgressBar() {
  const progressBar = document.getElementById('import-progress-bar');
  if (progressBar) {
    const percentage = (importState.currentStep / importState.totalSteps) * 100;
    progressBar.style.width = `${percentage}%`;
  }

  const progressText = document.getElementById('import-progress-text');
  if (progressText) {
    progressText.textContent = `Paso ${importState.currentStep} de ${importState.totalSteps}`;
  }
}

// Update navigation buttons
function updateNavigationButtons() {
  const prevBtns = document.querySelectorAll('.import-prev-step');
  const nextBtns = document.querySelectorAll('.import-next-step');
  const confirmBtn = document.getElementById('confirm-import-btn');
  const finishBtn = document.getElementById('finish-import-btn');

  prevBtns.forEach(btn => {
    btn.disabled = importState.currentStep === 1;
    // Hide on step 5 (success)
    btn.style.display = importState.currentStep === 5 ? 'none' : '';
  });

  nextBtns.forEach(btn => {
    // Hide next button on steps 4 and 5 (confirm and success)
    btn.style.display = (importState.currentStep >= 4) ? 'none' : '';
    btn.disabled = importState.currentStep === importState.totalSteps;
  });

  // Show confirm button only on step 4
  if (confirmBtn) {
    confirmBtn.style.display = (importState.currentStep === 4) ? 'inline-flex' : 'none';
  }

  // Show finish button only on step 5
  if (finishBtn) {
    finishBtn.style.display = (importState.currentStep === 5) ? 'inline-flex' : 'none';
  }
}

// Download template
function downloadTemplate() {
  try {
    // Create template with proper headers
    const headers = [
      'name',
      'description',
      'short_description',
      'category',
      'price',
      'image_url',
      'available',
      'paypal_link',
      'mercadolibre_link',
      'seo_keywords',
      'stock',
      'variants'
    ];

    // Example rows to help users understand the format
    const exampleRows = [
      {
        name: 'Producto Ejemplo 1',
        description: 'Descripción del producto ejemplo',
        category: 'Electrónica',
        short_description: 'Resumen corto para tarjetas y busqueda',
        price: '99.99',
        image_url: 'https://ejemplo.com/imagen1.jpg',
        available: 'Sí',
        paypal_link: '',
        mercadolibre_link: '',
        seo_keywords: 'producto ejemplo, electronica',
        stock: '12',
        variants: 'Color:Rojo|Azul;Talla:S|M|L'
      },
      {
        name: 'Producto Ejemplo 2',
        description: 'Otro producto de ejemplo',
        category: 'Electrónica',
        short_description: 'Descripcion corta opcional',
        price: '149.99',
        image_url: 'https://ejemplo.com/imagen2.jpg',
        available: 'Sí',
        paypal_link: '',
        mercadolibre_link: '',
        seo_keywords: 'oferta, gadget',
        stock: '5',
        variants: ''
      },
      {
        name: 'Producto Ejemplo 3',
        description: 'Un tercer producto',
        category: 'Hogar',
        short_description: '',
        price: '250.00',
        image_url: '',
        available: 'Sí',
        paypal_link: '',
        mercadolibre_link: '',
        seo_keywords: 'hogar',
        stock: '',
        variants: ''
      }
    ];

    // Build CSV with proper headers
    const csvLines = [headers.join(',')];
    exampleRows.forEach(row => {
      const values = headers.map(header => {
        const value = row[header] || '';
        // Escape quotes and wrap in quotes if contains comma or quote
        if (value.toString().includes(',') || value.toString().includes('"')) {
          return `"${value.toString().replace(/"/g, '""')}"`;
        }
        return value;
      });
      csvLines.push(values.join(','));
    });

    // Add BOM for Excel UTF-8 support
    const BOM = '\uFEFF';
    const csv = BOM + csvLines.join('\n');

    // Create download link
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    const url = URL.createObjectURL(blob);
    link.setAttribute('href', url);
    link.setAttribute('download', 'plantilla-productos-minitiendai.csv');
    link.style.visibility = 'hidden';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);

    showNotification('Plantilla descargada exitosamente', 'success');
  } catch (error) {
    console.error('Error downloading template:', error);
    showNotification('Error al descargar la plantilla', 'error');
  }
}

// Convert data to CSV
function convertToCSV(data) {
  if (!data || data.length === 0) return '';

  // Get headers
  const headers = Object.keys(data[0]);

  // Create CSV rows
  const rows = data.map(row => {
    return headers.map(header => {
      const value = row[header] || '';
      // Escape quotes and wrap in quotes if contains comma or quote
      if (value.toString().includes(',') || value.toString().includes('"')) {
        return `"${value.toString().replace(/"/g, '""')}"`;
      }
      return value;
    }).join(',');
  });

  // Combine header and rows
  return [headers.join(','), ...rows].join('\n');
}

// Handle file select
async function handleFileSelect(event) {
  const file = event.target.files[0];
  if (file) {
    await processFile(file);
  }
}

// Handle drag over
function handleDragOver(e) {
  e.preventDefault();
  e.stopPropagation();
  const dropZone = document.getElementById('import-drop-zone');
  if (dropZone) {
    dropZone.classList.add('dragover');
  }
}

// Handle drag leave
function handleDragLeave(e) {
  e.preventDefault();
  e.stopPropagation();
  const dropZone = document.getElementById('import-drop-zone');
  if (dropZone) {
    dropZone.classList.remove('dragover');
  }
}

// Handle file drop
async function handleFileDrop(e) {
  e.preventDefault();
  e.stopPropagation();
  const dropZone = document.getElementById('import-drop-zone');
  if (dropZone) {
    dropZone.classList.remove('dragover');
  }

  const files = e.dataTransfer.files;
  if (files.length > 0) {
    await processFile(files[0]);
  }
}

// Process file
async function processFile(file) {
  try {
    await ensureXLSX();
    // Validate file type
    const validTypes = [
      'text/csv',
      'application/vnd.ms-excel',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.oasis.opendocument.spreadsheet'
    ];

    if (file.size > MAX_IMPORT_FILE_SIZE) {
      showNotification('Archivo demasiado grande. El tamaño máximo es 5 MB.', 'error');
      return;
    }

    const validExtensions = ['.csv', '.xls', '.xlsx', '.ods'];
    const fileExtension = '.' + file.name.split('.').pop().toLowerCase();

    if (!validTypes.includes(file.type) && !validExtensions.includes(fileExtension)) {
      showNotification('Formato de archivo no válido. Usa CSV o Excel (.csv, .xls, .xlsx)', 'error');
      return;
    }

    // Store file data
    importState.fileData = file;

    // Show loading
    showImportLoading(true);

    // Parse file
    let parsedData;
    if (fileExtension === '.csv' || file.type === 'text/csv') {
      parsedData = await parseCSV(file);
    } else {
      parsedData = await parseExcel(file);
    }

    if (!parsedData || parsedData.length === 0) {
      showNotification('No se pudo leer el archivo. Verifica el formato.', 'error');
      showImportLoading(false);
      return;
    }

    // Store parsed data
    importState.parsedData = parsedData;

    // Validate data
    const validationResults = validateImportData(parsedData);
    importState.validationResults = validationResults;

    // Show preview
    displayDataPreview(parsedData, validationResults);

    // Move to next step
    showImportLoading(false);
    showNotification('Archivo procesado exitosamente', 'success');
    setTimeout(() => nextStep(), 500);

  } catch (error) {
    console.error('Error processing file:', error);
    showNotification('Error al procesar el archivo: ' + error.message, 'error');
    showImportLoading(false);
  }
}

// Parse CSV
async function parseCSV(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const text = e.target.result;
        const lines = text.split('\n').filter(line => line.trim());

        if (lines.length < 2) {
          reject(new Error('El archivo debe tener al menos una fila de encabezados y una fila de datos'));
          return;
        }

        // Parse header
        const headers = parseCSVLine(lines[0]).map(h => normalizeColumnName(h));

        // Parse data rows
        const data = [];
        for (let i = 1; i < lines.length; i++) {
          const values = parseCSVLine(lines[i]);
          if (values.length === 0 || values.every(v => !v || v.trim() === '')) continue;

          const row = {};
          headers.forEach((header, index) => {
            row[header] = values[index] || '';
          });
          data.push(row);
        }

        resolve(data);
      } catch (error) {
        reject(error);
      }
    };
    reader.onerror = () => reject(new Error('Error al leer el archivo'));
    reader.readAsText(file, 'UTF-8');
  });
}

// Parse CSV line (handles quoted values)
function parseCSVLine(line) {
  const result = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    const nextChar = line[i + 1];

    if (char === '"') {
      if (inQuotes && nextChar === '"') {
        current += '"';
        i++; // Skip next quote
      } else {
        inQuotes = !inQuotes;
      }
    } else if (char === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += char;
    }
  }
  result.push(current.trim());
  return result;
}

// Parse Excel file
async function parseExcel(file) {
  // Check if SheetJS is loaded
  if (typeof XLSX === 'undefined') {
    throw new Error('La librería de Excel no está cargada. Por favor recarga la página.');
  }

  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const data = new Uint8Array(e.target.result);
        const workbook = XLSX.read(data, { type: 'array' });

        // Get first sheet
        const firstSheetName = workbook.SheetNames[0];
        const worksheet = workbook.Sheets[firstSheetName];

        // Convert to JSON
        const jsonData = XLSX.utils.sheet_to_json(worksheet, { defval: '' });

        // Normalize column names
        const normalizedData = jsonData.map(row => {
          const normalized = {};
          Object.keys(row).forEach(key => {
            normalized[normalizeColumnName(key)] = row[key];
          });
          return normalized;
        });

        resolve(normalizedData);
      } catch (error) {
        reject(error);
      }
    };
    reader.onerror = () => reject(new Error('Error al leer el archivo'));
    reader.readAsArrayBuffer(file);
  });
}

// Normalize column name
function normalizeColumnName(name) {
  if (!name) return '';

  const normalized = name.toString().toLowerCase().trim();

  // Map common variations
  const mappings = {
    'nombre': 'name',
    'nombre del producto': 'name',
    'producto': 'name',
    'descripcion': 'description',
    'descripcion corta': 'short_description',
    'resumen': 'short_description',
    'short description': 'short_description',
    'descripción': 'description',
    'categoria': 'category',
    'categoría': 'category',
    'precio': 'price',
    'imagen': 'image_url',
    'url imagen': 'image_url',
    'image url': 'image_url',
    'url de imagen': 'image_url',
    'disponible': 'available',
    'paypal': 'paypal_link',
    'paypal link': 'paypal_link',
    'enlace paypal': 'paypal_link',
    'mercadolibre': 'mercadolibre_link',
    'mercado libre': 'mercadolibre_link',
    'mercadolibre link': 'mercadolibre_link',
    'enlace mercado libre': 'mercadolibre_link',
    'keywords': 'seo_keywords',
    'seo keywords': 'seo_keywords',
    'palabras clave': 'seo_keywords',
    'stock': 'stock',
    'inventario': 'stock',
    'existencia': 'stock',
    'variantes': 'variants',
    'variants': 'variants'
  };

  return mappings[normalized] || normalized.replace(/\s+/g, '_');
}

// Validate import data
function validateImportData(data) {
  const errors = [];
  const warnings = [];
  const validRows = [];
  // Shared rules live in js/import-validation.js (loaded before this script).
  const validation = (typeof globalThis !== 'undefined' && globalThis.MiniTiendAIImportValidation) || null;

  if (!data || data.length === 0) {
    errors.push('No hay datos para importar');
    return { errors, warnings, validRows };
  }

  // Size limit with a clear warning first (2026-11 audit: 1,400-row imports).
  const maxRows = validation ? validation.MAX_IMPORT_ROWS : Infinity;
  if (data.length > maxRows) {
    errors.push(`El archivo tiene ${data.length} filas de productos; el máximo por importación es ${maxRows}. Divide el catálogo en archivos más pequeños e impórtalos por separado.`);
    return { errors, warnings, validRows };
  }
  if (validation && data.length > validation.IMPORT_ROW_WARNING_THRESHOLD) {
    warnings.push(`Archivo grande (${data.length} filas): la importación puede tardar varios minutos y el navegador debe permanecer abierto.`);
  }

  data.forEach((row, index) => {
    const rowNumber = index + 2; // +2 because index starts at 0 and we skip header
    const rowErrors = [];
    const rowWarnings = [];
    const normalizedImageUrl = normalizeImportedImageUrl(row.image_url);

    // Check required fields
    if (!row.name || row.name.trim() === '') {
      rowErrors.push(`Fila ${rowNumber}: El nombre del producto es requerido`);
    }

    // Strict numeric price: non-empty and >= 0. `0` (number or text) is a
    // valid price; "10abc", "1,000" or negatives are rejected instead of
    // silently importing as 0/10 (TractomotoGT imported 989 products at 0).
    const rawPrice = row.price === 0 ? '0' : String(row.price ?? '').trim();
    if (rawPrice === '') {
      rowErrors.push(`Fila ${rowNumber}: El precio es requerido`);
    } else {
      const price = validation
        ? validation.parseImportPrice(rawPrice)
        : (() => {
          const parsed = parseFloat(rawPrice);
          return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
        })();
      if (price === null) {
        rowErrors.push(`Fila ${rowNumber}: El precio debe ser un número mayor o igual a 0 (sin texto ni separadores de miles; usa punto o coma decimal)`);
      }
    }

    // Validate image URL if provided
    if (row.image_url && row.image_url.trim() !== '' && !normalizedImageUrl) {
      rowWarnings.push(`Fila ${rowNumber}: La imagen no usa un enlace HTTPS válido y se omitirá`);
    }

    // Validate available field
    if (row.available && row.available.toString().toLowerCase() !== 'sí' &&
      row.available.toString().toLowerCase() !== 'si' &&
      row.available.toString().toLowerCase() !== 'yes' &&
      row.available.toString().toLowerCase() !== 'true' &&
      row.available.toString().toLowerCase() !== '1' &&
      row.available.toString().toLowerCase() !== 'no' &&
      row.available.toString().toLowerCase() !== 'false' &&
      row.available.toString().toLowerCase() !== '0' &&
      row.available.toString().trim() !== '') {
      rowWarnings.push(`Fila ${rowNumber}: El campo "disponible" debe ser Sí/No. Se asumirá como "Sí"`);
    }

    if (row.stock && parseImportStock(row.stock) === null) {
      rowWarnings.push(`Fila ${rowNumber}: El stock debe ser un numero entero mayor o igual a 0. Se omitira.`);
    }

    if (row.variants && cleanImportText(row.variants).includes(':') === false) {
      rowWarnings.push(`Fila ${rowNumber}: Las variantes deben usar el formato Grupo:Opcion|Opcion;Grupo:Opcion.`);
    }

    if (rowErrors.length === 0) {
      validRows.push({
        ...row,
        image_url: normalizedImageUrl,
        _rowNumber: rowNumber
      });
    } else {
      errors.push(...rowErrors);
    }

    if (rowWarnings.length > 0) {
      warnings.push(...rowWarnings);
    }
  });

  // Reject duplicated product names inside the same file (users re-import the
  // same spreadsheet and end up with shadow copies; the audit found several).
  // The first occurrence is kept, later ones are dropped with a clear error.
  if (validation && validRows.length > 0) {
    const duplicates = validation.findDuplicateImportNames(validRows);
    if (duplicates.length > 0) {
      const duplicateRowNumbers = new Set(duplicates.map(duplicate => duplicate.rowNumber));
      for (const duplicate of duplicates) {
        errors.push(`Fila ${duplicate.rowNumber}: Nombre duplicado en el archivo: "${duplicate.name}". Se mantiene la primera aparición (fila ${duplicate.firstRowNumber}) y esta fila se omite.`);
      }
      for (let i = validRows.length - 1; i >= 0; i -= 1) {
        if (duplicateRowNumbers.has(validRows[i]._rowNumber)) validRows.splice(i, 1);
      }
    }

    // A whole catalog at price 0 is almost always a mis-mapped column.
    if (validRows.length >= 10) {
      const everyPriceZero = validRows.every(row => validation.parseImportPrice(row.price) === 0);
      if (everyPriceZero) {
        warnings.push('Todas las filas tienen precio 0. Verifica que la columna de precio esté mapeada correctamente antes de confirmar la importación.');
      }
    }
  }

  return { errors, warnings, validRows };
}

function appendImportText(parent, tagName, text, className = '') {
  const element = document.createElement(tagName);
  if (className) element.className = className;
  element.textContent = String(text);
  parent.appendChild(element);
  return element;
}

function appendImportStatCard(container, { count, iconClass, label, stateClass }) {
  const card = document.createElement('div');
  card.className = `import-stat-card${stateClass ? ` ${stateClass}` : ''}`;
  const icon = document.createElement('i');
  icon.className = iconClass;
  card.appendChild(icon);
  const content = document.createElement('div');
  appendImportText(content, 'strong', count);
  appendImportText(content, 'span', label);
  card.appendChild(content);
  container.appendChild(card);
}

function appendImportMessages(container, { className, iconClass, messages, title, visibleLimit }) {
  if (!messages.length) return;
  const section = document.createElement('div');
  section.className = className;
  const heading = document.createElement('h4');
  const icon = document.createElement('i');
  icon.className = iconClass;
  heading.appendChild(icon);
  appendImportText(heading, 'span', title);
  section.appendChild(heading);

  const list = document.createElement('ul');
  messages.slice(0, visibleLimit).forEach(message => appendImportText(list, 'li', message));
  if (messages.length > visibleLimit) {
    appendImportText(list, 'li', `... y ${messages.length - visibleLimit} mensajes más`);
  }
  section.appendChild(list);
  container.appendChild(section);
}

function renderImportPreview(container, validationResults) {
  if (!container || !validationResults) return;
  const { errors, warnings, validRows } = validationResults;
  container.replaceChildren();

  const stats = document.createElement('div');
  stats.className = 'import-preview-stats';
  appendImportStatCard(stats, {
    count: validRows.length,
    iconClass: 'fas fa-check-circle',
    label: 'Productos válidos',
    stateClass: 'success'
  });
  appendImportStatCard(stats, {
    count: errors.length,
    iconClass: 'fas fa-exclamation-circle',
    label: 'Errores',
    stateClass: errors.length ? 'error' : ''
  });
  appendImportStatCard(stats, {
    count: warnings.length,
    iconClass: 'fas fa-exclamation-triangle',
    label: 'Advertencias',
    stateClass: warnings.length ? 'warning' : ''
  });
  container.appendChild(stats);

  appendImportMessages(container, {
    className: 'import-errors',
    iconClass: 'fas fa-times-circle',
    messages: errors,
    title: 'Errores que deben corregirse:',
    visibleLimit: 10
  });
  appendImportMessages(container, {
    className: 'import-warnings',
    iconClass: 'fas fa-exclamation-triangle',
    messages: warnings,
    title: 'Advertencias:',
    visibleLimit: 5
  });

  if (!validRows.length) return;
  const tableContainer = document.createElement('div');
  tableContainer.className = 'import-preview-table-container';
  appendImportText(tableContainer, 'h4', 'Vista previa de productos (primeros 5):');

  const table = document.createElement('table');
  table.className = 'import-preview-table';
  const head = document.createElement('thead');
  const headerRow = document.createElement('tr');
  ['Nombre', 'Categoría', 'Precio', 'Disponible'].forEach(label => appendImportText(headerRow, 'th', label));
  head.appendChild(headerRow);
  table.appendChild(head);

  const body = document.createElement('tbody');
  validRows.slice(0, 5).forEach(row => {
    const availableValue = row.available ? row.available.toString().toLowerCase().trim() : '';
    const isExplicitNo = availableValue === 'no' || availableValue === 'false' || availableValue === '0';
    const tableRow = document.createElement('tr');
    appendImportText(tableRow, 'td', row.name || '');
    appendImportText(tableRow, 'td', row.category || 'Sin categoría');
    appendImportText(tableRow, 'td', `$${parseFloat(row.price || 0).toFixed(2)}`);
    appendImportText(tableRow, 'td', isExplicitNo ? 'No' : 'Sí');
    body.appendChild(tableRow);
  });
  table.appendChild(body);
  tableContainer.appendChild(table);
  if (validRows.length > 5) {
    appendImportText(tableContainer, 'p', `... y ${validRows.length - 5} productos más`, 'import-preview-more');
  }
  container.appendChild(tableContainer);
}

// Display data preview
function displayDataPreview(_data, validationResults) {
  const previewContainer = document.getElementById('import-preview-container');
  if (!previewContainer) return;

  const { validRows } = validationResults;
  const confirmProductsCount = document.getElementById('confirm-products-count');
  const confirmCategoriesCount = document.getElementById('confirm-categories-count');
  if (confirmProductsCount) confirmProductsCount.textContent = validRows.length;

  const uniqueCategories = new Set(validRows.map(row => getImportCategoryKey(row.category)).filter(Boolean));
  if (confirmCategoriesCount) confirmCategoriesCount.textContent = uniqueCategories.size;

  renderImportPreview(previewContainer, validationResults);
  importState.importPreview = validRows.map(row => ({ ...row }));
  importState.importExecution = null;
}

// Show import loading
function showImportLoading(show) {
  const loadingEl = document.getElementById('import-loading');
  if (loadingEl) {
    loadingEl.style.display = show ? 'flex' : 'none';
  }
}

function getImportExecutionCounts(execution) {
  return {
    categoriesCompleted: execution.completedCategoryKeys.size,
    categoriesFailed: execution.failedCategories.size,
    categoriesTotal: execution.categories.length,
    productsCompleted: execution.completedProductIds.size,
    productsFailed: execution.failedProducts.size,
    productsPending: execution.products.length - execution.completedProductIds.size,
    productsTotal: execution.products.length
  };
}

function renderImportExecutionProgress(execution) {
  const container = document.getElementById('import-validation-container');
  if (!container || !execution) return;
  const previous = container.querySelector('.import-execution-progress');
  if (previous) previous.remove();

  const counts = getImportExecutionCounts(execution);
  const panel = document.createElement('div');
  panel.className = `import-execution-progress ${execution.status}`;
  appendImportText(panel, 'h4', execution.status === 'complete' ? 'Importación completada' : 'Progreso de importación');
  appendImportText(
    panel,
    'p',
    `Productos completados: ${counts.productsCompleted} de ${counts.productsTotal}. Fallidos: ${counts.productsFailed}. Pendientes: ${counts.productsPending}.`
  );
  appendImportText(
    panel,
    'p',
    `Categorías resueltas: ${counts.categoriesCompleted} de ${counts.categoriesTotal}. Fallidas: ${counts.categoriesFailed}.`
  );
  if (execution.lastError) appendImportText(panel, 'p', execution.lastError, 'import-execution-error');
  container.appendChild(panel);
}

function setConfirmImportButtonState({ busy = false, pending = 0 } = {}) {
  const confirmBtn = document.getElementById('confirm-import-btn');
  if (!confirmBtn) return;
  confirmBtn.disabled = busy;
  if (busy) {
    confirmBtn.textContent = 'Importando...';
  } else if (pending > 0) {
    confirmBtn.textContent = `Reintentar pendientes (${pending})`;
  } else {
    confirmBtn.textContent = 'Importar Productos';
  }
}

// Confirm import
async function confirmImport() {
  if (!importState.importPreview || importState.importPreview.length === 0) {
    showNotification('No hay productos válidos para importar', 'error');
    return;
  }

  if (!currentStore) {
    showNotification('No hay tienda seleccionada', 'error');
    return;
  }

  const execution = ensureImportExecution(importState.importPreview, currentStore.id);
  execution.status = 'running';
  execution.lastError = '';
  execution.failedCategories.clear();
  showImportLoading(true);
  setConfirmImportButtonState({ busy: true });
  renderImportExecutionProgress(execution);

  try {
    // Get existing categories
    const existingCategories = await getExistingCategories();

    // Create category map
    const categoryMap = new Map();
    for (const category of existingCategories) {
      categoryMap.set(getImportCategoryKey(category.name), category.id);
    }

    // Process products. Bulk imports used to run serially (one round-trip per
    // category + product); a 200-row CSV took ~40s. We now:
    //  1. Pre-allocate category doc refs so we know the id before commit.
    //  2. Commit categories in one batch (size << 500 in realistic imports).
    //  3. Commit products in chunks of 400 (Firestore hard cap is 500).
    const db = firebase.firestore();
    const serverTs = firebase.firestore.FieldValue.serverTimestamp;
    const BATCH_SIZE = 400;

    // Phase 1 — plan new categories and resolve categoryId for every product.
    const newCategoryOps = []; // { ref, data, key }
    for (const category of execution.categories) {
      if (categoryMap.has(category.key)) {
        execution.completedCategoryKeys.add(category.key);
        continue;
      }

      const categoryRef = db.collection('categories').doc(category.id);
      categoryMap.set(category.key, category.id);
      newCategoryOps.push({
        key: category.key,
        ref: categoryRef,
        data: {
          storeId: currentStore.id,
          name: category.name,
          description: '',
          order: existingCategories.length + newCategoryOps.length,
          userId: currentUser.uid,
          ownerId: currentUser.uid,
          createdAt: serverTs(),
          updatedAt: serverTs()
        }
      });
    }
    renderImportExecutionProgress(execution);

    // Phase 2 — commit categories. One batch is enough unless a single import
    // introduces >500 new category names, which never happens in practice.
    if (newCategoryOps.length) {
      for (let i = 0; i < newCategoryOps.length; i += BATCH_SIZE) {
        const batch = db.batch();
        const chunk = newCategoryOps.slice(i, i + BATCH_SIZE);
        for (const op of chunk) batch.set(op.ref, op.data);
        try {
          await batch.commit();
          for (const op of chunk) {
            execution.completedCategoryKeys.add(op.key);
            execution.failedCategories.delete(op.key);
          }
          renderImportExecutionProgress(execution);
        } catch (error) {
          console.error('[import] category batch error:', error);
          for (const op of chunk) execution.failedCategories.set(op.key, error.message);
          throw new Error(`No se pudieron crear las categorías requeridas: ${error.message}`, { cause: error });
        }
      }
    }

    // Phase 3 — commit products in chunks.
    execution.failedProducts.clear();
    const productPlans = execution.products
      .filter(product => !execution.completedProductIds.has(product.id))
      .map(product => {
        const productData = product.row;
        const availableValue = productData.available ? productData.available.toString().toLowerCase().trim() : '';
        const explicitNo = availableValue === 'no' || availableValue === 'false' || availableValue === '0';
        return {
          ...product,
          ref: db.collection('products').doc(product.id),
          data: buildImportedProductData(productData, {
            storeId: currentStore.id,
            categoryId: product.categoryKey ? categoryMap.get(product.categoryKey) : null,
            available: !explicitNo,
            userId: currentUser.uid,
            timestamp: serverTs
          })
        };
      });

    for (let i = 0; i < productPlans.length; i += BATCH_SIZE) {
      const chunk = productPlans.slice(i, i + BATCH_SIZE);
      const batch = db.batch();
      for (const plan of chunk) batch.set(plan.ref, plan.data);
      try {
        await batch.commit();
        for (const plan of chunk) {
          execution.completedProductIds.add(plan.id);
          execution.failedProducts.delete(plan.id);
        }
      } catch (error) {
        console.error('[import] product batch error:', error);
        // Fall back to per-doc writes for this chunk so a single bad row
        // doesn't sink the whole import.
        for (const plan of chunk) {
          try {
            await plan.ref.set(plan.data);
            execution.completedProductIds.add(plan.id);
            execution.failedProducts.delete(plan.id);
          } catch (rowErr) {
            console.error(`[import] row error for ${plan.displayName}:`, rowErr);
            execution.failedProducts.set(plan.id, `Error al importar "${plan.displayName}": ${rowErr.message}`);
          }
        }
      }
      renderImportExecutionProgress(execution);
    }

    const counts = getImportExecutionCounts(execution);
    if (counts.productsPending > 0 || counts.productsFailed > 0) {
      execution.status = 'failed';
      execution.lastError = `${counts.productsCompleted} de ${counts.productsTotal} productos completados. Usa Reintentar para procesar los ${counts.productsPending} pendientes sin duplicar los ya guardados.`;
      renderImportExecutionProgress(execution);
      showNotification(execution.lastError, 'warning');
      return;
    }

    execution.status = 'complete';
    execution.lastError = '';
    renderImportExecutionProgress(execution);
    showNotification(`¡Importación completada! ${counts.productsCompleted} productos listos.`, 'success');
    showStep(5);

    // Reload products and categories after a short delay
    setTimeout(() => {
      // Reload dashboard data first; storefront loaders need a storeId argument.
      const loadProductsFn =
        (typeof loadProductsManually === 'function' && loadProductsManually) ||
        window.loadProductsManually ||
        (typeof loadProducts === 'function' && loadProducts) ||
        window.loadProducts;
      if (typeof loadProductsFn === 'function') {
        Promise.resolve(loadProductsFn.length > 0 ? loadProductsFn(currentStore.id) : loadProductsFn())
          .catch(error => console.warn('[import] product reload failed:', error));
      }

      const loadCategoriesFn =
        (typeof loadCategoriesManually === 'function' && loadCategoriesManually) ||
        window.loadCategoriesManually ||
        (typeof loadCategories === 'function' && loadCategories) ||
        window.loadCategories;
      if (typeof loadCategoriesFn === 'function') {
        Promise.resolve(loadCategoriesFn.length > 0 ? loadCategoriesFn(currentStore.id) : loadCategoriesFn())
          .catch(error => console.warn('[import] category reload failed:', error));
      }
    }, 500);

  } catch (error) {
    console.error('Error during import:', error);
    execution.status = 'failed';
    execution.lastError = `Error durante la importación: ${error.message}`;
    renderImportExecutionProgress(execution);
    showNotification(execution.lastError, 'error');
  } finally {
    showImportLoading(false);
    const counts = getImportExecutionCounts(execution);
    setConfirmImportButtonState({ pending: execution.status === 'complete' ? 0 : counts.productsPending });
  }
}

// Get existing categories
async function getExistingCategories() {
  if (!currentStore) return [];

  try {
    const snapshot = await firebase.firestore()
      .collection('categories')
      .where('storeId', '==', currentStore.id)
      .get();

    return snapshot.docs.map(doc => ({
      id: doc.id,
      ...doc.data()
    }));
  } catch (error) {
    console.error('Error getting categories:', error);
    throw new Error(`No se pudieron consultar las categorías existentes: ${error.message}`, { cause: error });
  }
}

// Export functions
window.ImportFeature = {
  initialize: initializeImport,
  open: openImportModal,
  close: closeImportModal
};

// Also expose showImportModal globally for onclick handlers
window.showImportModal = openImportModal;
window.openImportModal = openImportModal;
window.closeImportModal = closeImportModal;

