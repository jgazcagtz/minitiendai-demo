/** Public worksheet: deterministic calculation, no persistence or network. */
export function calculateContribution(values) {
  const keys = ['price', 'cost', 'packaging', 'delivery', 'fee'];
  if (keys.some((key) => values[key] === '' || values[key] === null || values[key] === undefined)) return null;
  const numbers = Object.fromEntries(keys.map((key) => [key, Number(values[key])]));
  if (keys.some((key) => !Number.isFinite(numbers[key]) || numbers[key] < 0 || numbers[key] > 1e9)) return null;
  if (numbers.price <= 0 || numbers.fee > 100) return null;
  const contribution = numbers.price * (1 - numbers.fee / 100) - numbers.cost - numbers.packaging - numbers.delivery;
  return { contribution, marginPercent: contribution / numbers.price * 100 };
}

if (typeof document !== 'undefined') {
  document.querySelectorAll('[data-margin-worksheet]').forEach((worksheet) => {
    const fields = [...worksheet.querySelectorAll('[data-margin-field]')];
    const formatter = new Intl.NumberFormat(worksheet.dataset.locale || 'es', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const update = () => {
      const result = fields.every((field) => field.checkValidity())
        ? calculateContribution(Object.fromEntries(fields.map((field) => [field.dataset.marginField, field.value])))
        : null;
      worksheet.querySelector('[data-margin-error]').hidden = Boolean(result);
      worksheet.querySelector('output').hidden = !result;
      fields.forEach((field) => field.setAttribute('aria-invalid', String(!field.checkValidity())));
      if (!result) return;
      worksheet.querySelector('[data-margin-contribution]').textContent = formatter.format(result.contribution);
      worksheet.querySelector('[data-margin-percent]').textContent = formatter.format(result.marginPercent) + '%';
    };
    fields.forEach((field) => field.addEventListener('input', update));
    update();
  });
}
