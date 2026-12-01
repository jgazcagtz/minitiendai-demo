// Demo Store Loader - Lightweight script for loading demo stores from main page
// This script handles the demo store functionality without loading the full store.js

(function() {
  'use strict';

  // Demo stores data - complete version with categories and products
  const demoStores = {
    restaurant: {
      name: 'Restaurante El Sabor',
      description: 'Deliciosos platillos mexicanos preparados con ingredientes frescos',
      phone: '5512345678',
      address: 'Centro Histórico, CDMX',
      businessHours: '9:00 AM - 10:00 PM',
      industry: 'Restaurante',
      theme: 'modern',
      keywords: ['mexicano', 'tradicional', 'familiar'],
      defaultLocale: 'es',
      enabledLocales: ['es', 'en', 'pt'],
      translations: {
        en: {
          name: 'El Sabor Restaurant',
          description: 'Mexican favorites prepared with fresh ingredients',
          address: 'Historic Center, Mexico City',
          businessHours: '9:00 AM - 10:00 PM',
          industry: 'Restaurant',
          keywords: ['Mexican', 'traditional', 'family-friendly']
        },
        pt: {
          name: 'Restaurante El Sabor',
          description: 'Pratos mexicanos preparados com ingredientes frescos',
          address: 'Centro Histórico, Cidade do México',
          businessHours: '9h às 22h',
          industry: 'Restaurante',
          keywords: ['mexicano', 'tradicional', 'para toda a família']
        }
      },
      socialMedia: {
        instagram: '@elsabor_restaurante',
        facebook: 'RestauranteElSabor'
      },
      categories: [
        {
          id: 'demo-comidas',
          name: 'Comidas',
          description: 'Platillos principales',
          translations: {
            en: { name: 'Main Dishes', description: 'Mexican favorites made to order' },
            pt: { name: 'Pratos principais', description: 'Pratos mexicanos preparados na hora' }
          }
        },
        {
          id: 'demo-bebidas',
          name: 'Bebidas',
          description: 'Refrescos y bebidas',
          translations: {
            en: { name: 'Drinks', description: 'Refreshing drinks and house specialties' },
            pt: { name: 'Bebidas', description: 'Bebidas refrescantes e especialidades da casa' }
          }
        },
        {
          id: 'demo-postres',
          name: 'Postres',
          description: 'Deliciosos postres caseros',
          translations: {
            en: { name: 'Desserts', description: 'Homemade desserts to finish your meal' },
            pt: { name: 'Sobremesas', description: 'Sobremesas caseiras para terminar a refeição' }
          }
        }
      ],
      products: [
        {
          id: 'demo-tacos',
          name: 'Tacos al Pastor',
          description: 'Tortillas de maíz con carne de cerdo marinada, cebolla, cilantro y piña',
          price: 25,
          categoryId: 'demo-comidas',
          image: 'https://images.unsplash.com/photo-1504674900247-0877df9cc836?w=400&h=400&fit=crop&crop=center',
          translations: {
            en: {
              name: 'Pastor-Style Tacos',
              description: 'Corn tortillas with marinated pork, onion, cilantro, and pineapple'
            },
            pt: {
              name: 'Tacos al Pastor',
              description: 'Tortilhas de milho com carne suína marinada, cebola, coentro e abacaxi'
            }
          },
          available: true
        },
        {
          id: 'demo-enchiladas',
          name: 'Enchiladas Verdes',
          description: 'Tortillas rellenas de pollo bañadas en salsa verde con crema y queso',
          price: 45,
          categoryId: 'demo-comidas',
          image: 'https://images.unsplash.com/photo-1563379926898-05f4575a45d8?w=400&h=400&fit=crop&crop=center',
          translations: {
            en: {
              name: 'Green Enchiladas',
              description: 'Chicken-filled tortillas covered in green salsa, cream, and cheese'
            },
            pt: {
              name: 'Enchiladas Verdes',
              description: 'Tortilhas recheadas com frango, molho verde, creme e queijo'
            }
          },
          available: true
        },
        {
          id: 'demo-horchata',
          name: 'Horchata Fresca',
          description: 'Bebida tradicional mexicana de arroz con canela',
          price: 15,
          categoryId: 'demo-bebidas',
          image: 'https://images.unsplash.com/photo-1544145945-f90425340c7e?w=400&h=400&fit=crop&crop=center',
          translations: {
            en: {
              name: 'Fresh Horchata',
              description: 'Traditional Mexican rice drink with cinnamon'
            },
            pt: {
              name: 'Horchata Gelada',
              description: 'Bebida mexicana tradicional de arroz com canela'
            }
          },
          available: true
        },
        {
          id: 'demo-flan',
          name: 'Flan Napolitano',
          description: 'Postre tradicional con vainilla y caramelo',
          price: 30,
          categoryId: 'demo-postres',
          image: 'https://images.unsplash.com/photo-1488477304112-4944851de03d?w=400&h=400&fit=crop&crop=center',
          translations: {
            en: {
              name: 'Neapolitan Flan',
              description: 'Traditional vanilla custard with caramel'
            },
            pt: {
              name: 'Pudim Napolitano',
              description: 'Pudim tradicional de baunilha com caramelo'
            }
          },
          available: true
        }
      ]
    },

    boutique: {
      name: 'Moda Elegante',
      description: 'Ropa y accesorios para la mujer moderna',
      phone: '5512345678',
      address: 'Zona Rosa, CDMX',
      businessHours: '10:00 AM - 8:00 PM',
      industry: 'Tienda de Ropa',
      theme: 'pink',
      keywords: ['moda', 'elegante', 'mujer', 'accesorios'],
      defaultLocale: 'es',
      enabledLocales: ['es', 'en', 'pt'],
      translations: {
        en: {
          name: 'Elegant Fashion',
          description: 'Clothing and accessories for the modern woman',
          address: 'Zona Rosa, Mexico City',
          businessHours: '10:00 AM - 8:00 PM',
          industry: 'Clothing Store',
          keywords: ['fashion', 'elegant', 'women', 'accessories']
        },
        pt: {
          name: 'Moda Elegante',
          description: 'Roupas e acessórios para a mulher moderna',
          address: 'Zona Rosa, Cidade do México',
          businessHours: '10h às 20h',
          industry: 'Loja de roupas',
          keywords: ['moda', 'elegante', 'feminina', 'acessórios']
        }
      },
      socialMedia: {
        instagram: '@modaelegante_mx',
        facebook: 'ModaEleganteMX'
      },
      categories: [
        {
          id: 'demo-vestidos',
          name: 'Vestidos',
          description: 'Vestidos para toda ocasión',
          translations: {
            en: { name: 'Dresses', description: 'Dresses for every occasion' },
            pt: { name: 'Vestidos', description: 'Vestidos para todas as ocasiões' }
          }
        },
        {
          id: 'demo-blusas',
          name: 'Blusas',
          description: 'Blusas y tops',
          translations: {
            en: { name: 'Blouses', description: 'Blouses and tops' },
            pt: { name: 'Blusas', description: 'Blusas e tops' }
          }
        },
        {
          id: 'demo-accesorios',
          name: 'Accesorios',
          description: 'Bolsos, joyería y más',
          translations: {
            en: { name: 'Accessories', description: 'Handbags, jewelry, and more' },
            pt: { name: 'Acessórios', description: 'Bolsas, joias e muito mais' }
          }
        }
      ],
      products: [
        {
          id: 'demo-vestido',
          name: 'Vestido Floral',
          description: 'Vestido ligero con estampado floral, perfecto para primavera',
          price: 450,
          categoryId: 'demo-vestidos',
          image: 'https://images.unsplash.com/photo-1515372039744-b8f02a3ae446?w=400&h=400&fit=crop&crop=center',
          translations: {
            en: {
              name: 'Floral Dress',
              description: 'Lightweight floral-print dress, perfect for spring'
            },
            pt: {
              name: 'Vestido Floral',
              description: 'Vestido leve com estampa floral, perfeito para a primavera'
            }
          },
          available: true
        },
        {
          id: 'demo-blusa',
          name: 'Blusa Blanca',
          description: 'Blusa clásica blanca de algodón, ideal para el trabajo',
          price: 250,
          categoryId: 'demo-blusas',
          image: 'https://images.unsplash.com/photo-1434389677669-e08b4cac3105?w=400&h=400&fit=crop&crop=center',
          translations: {
            en: {
              name: 'White Cotton Blouse',
              description: 'Classic white cotton blouse, ideal for work'
            },
            pt: {
              name: 'Blusa Branca de Algodão',
              description: 'Blusa branca clássica de algodão, ideal para o trabalho'
            }
          },
          available: true
        },
        {
          id: 'demo-bolso',
          name: 'Bolso de Cuero',
          description: 'Bolso elegante de cuero genuino, con múltiples compartimentos',
          price: 800,
          categoryId: 'demo-accesorios',
          image: 'https://images.unsplash.com/photo-1553062407-98eeb64c6a62?w=400&h=400&fit=crop&crop=center',
          translations: {
            en: {
              name: 'Leather Handbag',
              description: 'Elegant genuine leather handbag with multiple compartments'
            },
            pt: {
              name: 'Bolsa de Couro',
              description: 'Bolsa elegante de couro legítimo com vários compartimentos'
            }
          },
          available: true
        },
        {
          id: 'demo-collar',
          name: 'Collar de Plata',
          description: 'Collar delicado de plata esterlina con diseño minimalista',
          price: 350,
          categoryId: 'demo-accesorios',
          image: 'https://images.unsplash.com/photo-1515562141207-7a88fb7ce338?w=400&h=400&fit=crop&crop=center',
          translations: {
            en: {
              name: 'Sterling Silver Necklace',
              description: 'Delicate sterling silver necklace with a minimalist design'
            },
            pt: {
              name: 'Colar de Prata',
              description: 'Colar delicado de prata de lei com design minimalista'
            }
          },
          available: true
        }
      ]
    },

    tech: {
      name: 'TechZone',
      description: 'Todo lo que necesitas en tecnología y gadgets',
      phone: '5512345678',
      address: 'Polanco, CDMX',
      businessHours: '9:00 AM - 9:00 PM',
      industry: 'Tienda de Tecnología',
      theme: 'dark',
      keywords: ['tecnología', 'gadgets', 'computadoras', 'celulares'],
      defaultLocale: 'es',
      enabledLocales: ['es', 'en', 'pt'],
      translations: {
        en: {
          name: 'TechZone',
          description: 'Everything you need in technology and gadgets',
          address: 'Polanco, Mexico City',
          businessHours: '9:00 AM - 9:00 PM',
          industry: 'Technology Store',
          keywords: ['technology', 'gadgets', 'computers', 'phones']
        },
        pt: {
          name: 'TechZone',
          description: 'Tudo o que você precisa em tecnologia e gadgets',
          address: 'Polanco, Cidade do México',
          businessHours: '9h às 21h',
          industry: 'Loja de tecnologia',
          keywords: ['tecnologia', 'gadgets', 'computadores', 'celulares']
        }
      },
      socialMedia: {
        instagram: '@techzone_mx',
        facebook: 'TechZoneMX'
      },
      categories: [
        {
          id: 'demo-celulares',
          name: 'Celulares',
          description: 'Smartphones y accesorios',
          translations: {
            en: { name: 'Phones', description: 'Smartphones and mobile accessories' },
            pt: { name: 'Celulares', description: 'Smartphones e acessórios para celular' }
          }
        },
        {
          id: 'demo-computadoras',
          name: 'Computadoras',
          description: 'Laptops y computadoras de escritorio',
          translations: {
            en: { name: 'Computers', description: 'Laptops and desktop computers' },
            pt: { name: 'Computadores', description: 'Notebooks e computadores de mesa' }
          }
        },
        {
          id: 'demo-accesorios',
          name: 'Accesorios',
          description: 'Cables, cargadores y más',
          translations: {
            en: { name: 'Accessories', description: 'Cables, chargers, and more' },
            pt: { name: 'Acessórios', description: 'Cabos, carregadores e muito mais' }
          }
        }
      ],
      products: [
        {
          id: 'demo-iphone',
          name: 'iPhone 15 Pro',
          description: 'El último iPhone con cámara profesional y procesador A17 Pro',
          price: 25000,
          categoryId: 'demo-celulares',
          image: 'https://images.unsplash.com/photo-1592750475338-74b7b21085ab?w=400&h=400&fit=crop&crop=center',
          translations: {
            en: {
              name: 'iPhone 15 Pro',
              description: 'The latest iPhone with a pro camera system and A17 Pro chip'
            },
            pt: {
              name: 'iPhone 15 Pro',
              description: 'O iPhone mais recente com sistema de câmera profissional e chip A17 Pro'
            }
          },
          available: true
        },
        {
          id: 'demo-macbook',
          name: 'MacBook Air M3',
          description: 'Laptop ultraligera con chip M3, perfecta para trabajo y creatividad',
          price: 22000,
          categoryId: 'demo-computadoras',
          image: 'https://images.unsplash.com/photo-1541807084-5c52b6b3adef?w=400&h=400&fit=crop&crop=center',
          translations: {
            en: {
              name: 'MacBook Air M3',
              description: 'Ultralight laptop with an M3 chip for work and creative projects'
            },
            pt: {
              name: 'MacBook Air M3',
              description: 'Notebook ultraleve com chip M3 para trabalho e projetos criativos'
            }
          },
          available: true
        },
        {
          id: 'demo-cargador',
          name: 'Cargador Rápido 65W',
          description: 'Cargador USB-C de alta potencia compatible con múltiples dispositivos',
          price: 800,
          categoryId: 'demo-accesorios',
          image: 'https://images.unsplash.com/photo-1586953208448-b95a79798f07?w=400&h=400&fit=crop&crop=center',
          translations: {
            en: {
              name: '65W Fast Charger',
              description: 'High-power USB-C charger compatible with multiple devices'
            },
            pt: {
              name: 'Carregador Rápido de 65 W',
              description: 'Carregador USB-C de alta potência compatível com vários dispositivos'
            }
          },
          available: true
        },
        {
          id: 'demo-case',
          name: 'Case Protector',
          description: 'Funda protectora resistente a caídas con diseño elegante',
          price: 300,
          categoryId: 'demo-celulares',
          image: 'https://images.unsplash.com/photo-1511707171634-5f897ff02aa9?w=400&h=400&fit=crop&crop=center',
          translations: {
            en: {
              name: 'Protective Phone Case',
              description: 'Drop-resistant phone case with an elegant design'
            },
            pt: {
              name: 'Capa Protetora',
              description: 'Capa resistente a quedas com design elegante'
            }
          },
          available: true
        }
      ]
    }
  };

  demoStores.grocery = {
  "name": "Abarrotes del Barrio",
  "description": "Catálogo de ejemplo de productos empacados: los precios y existencias son ilustrativos.",
  "phone": "5512345678",
  "address": "Ciudad de México",
  "businessHours": "9:00–20:00",
  "industry": "Abarrotes",
  "theme": "dark",
  "designPreset": "catalog",
  "storeType": "store",
  "currency": "MXN",
  "defaultLocale": "es",
  "enabledLocales": [
    "es",
    "en",
    "pt"
  ],
  "translations": {
    "en": {
      "name": "Neighborhood Grocery",
      "description": "Example catalog of packaged groceries: prices and stock are illustrative.",
      "address": "Mexico City",
      "industry": "Grocery"
    },
    "pt": {
      "name": "Mercadinho do Bairro",
      "description": "Catálogo de exemplo de produtos embalados: preços e estoque são ilustrativos.",
      "address": "Cidade do México",
      "industry": "Mercearia"
    }
  },
  "categories": [
    {
      "id": "demo-grocery-category-0",
      "name": "Despensa",
      "description": "Arroz, frijoles y productos básicos",
      "translations": {
        "en": {
          "name": "Pantry",
          "description": "Rice, beans and everyday staples"
        },
        "pt": {
          "name": "Mercearia",
          "description": "Arroz, feijão e itens básicos"
        }
      }
    },
    {
      "id": "demo-grocery-category-1",
      "name": "Bebidas",
      "description": "Agua y bebidas empacadas",
      "translations": {
        "en": {
          "name": "Drinks",
          "description": "Water and packaged drinks"
        },
        "pt": {
          "name": "Bebidas",
          "description": "Água e bebidas embaladas"
        }
      }
    },
    {
      "id": "demo-grocery-category-2",
      "name": "Hogar",
      "description": "Productos esenciales para el hogar",
      "translations": {
        "en": {
          "name": "Household",
          "description": "Household essentials"
        },
        "pt": {
          "name": "Casa",
          "description": "Itens essenciais para a casa"
        }
      }
    },
    {
      "id": "demo-grocery-category-3",
      "name": "Botanas",
      "description": "Galletas y botanas empacadas",
      "translations": {
        "en": {
          "name": "Snacks",
          "description": "Packaged snacks"
        },
        "pt": {
          "name": "Lanches",
          "description": "Biscoitos e lanches embalados"
        }
      }
    }
  ],
  "products": [
    {
      "id": "demo-grocery-product-0",
      "name": "Arroz 1 kg",
      "description": "Una bolsa sellada de 1 kg",
      "categoryId": "demo-grocery-category-0",
      "price": 32,
      "stock": 12,
      "available": true,
      "translations": {
        "en": {
          "name": "Rice 1 kg",
          "description": "One sealed 1 kg bag"
        },
        "pt": {
          "name": "Arroz 1 kg",
          "description": "Um pacote lacrado de 1 kg"
        }
      }
    },
    {
      "id": "demo-grocery-product-1",
      "name": "Frijol 900 g",
      "description": "Una bolsa sellada de 900 g",
      "categoryId": "demo-grocery-category-0",
      "price": 38,
      "stock": 8,
      "available": true,
      "translations": {
        "en": {
          "name": "Beans 900 g",
          "description": "One sealed 900 g bag"
        },
        "pt": {
          "name": "Feijão 900 g",
          "description": "Um pacote lacrado de 900 g"
        }
      }
    },
    {
      "id": "demo-grocery-product-2",
      "name": "Agua 1 L",
      "description": "Una botella de 1 L",
      "categoryId": "demo-grocery-category-1",
      "price": 15,
      "stock": 24,
      "available": true,
      "translations": {
        "en": {
          "name": "Water 1 L",
          "description": "One 1 L bottle"
        },
        "pt": {
          "name": "Água 1 L",
          "description": "Uma garrafa de 1 L"
        }
      }
    },
    {
      "id": "demo-grocery-product-3",
      "name": "Leche 1 L",
      "description": "Un envase de 1 L",
      "categoryId": "demo-grocery-category-1",
      "price": 28,
      "stock": 6,
      "available": true,
      "translations": {
        "en": {
          "name": "Milk 1 L",
          "description": "One 1 L carton"
        },
        "pt": {
          "name": "Leite 1 L",
          "description": "Uma caixa de 1 L"
        }
      }
    },
    {
      "id": "demo-grocery-product-4",
      "name": "Jabón para Trastes 750 ml",
      "description": "Una botella de 750 ml",
      "categoryId": "demo-grocery-category-2",
      "price": 35,
      "stock": 4,
      "available": true,
      "translations": {
        "en": {
          "name": "Dish Soap 750 ml",
          "description": "One 750 ml bottle"
        },
        "pt": {
          "name": "Detergente 750 ml",
          "description": "Uma garrafa de 750 ml"
        }
      }
    },
    {
      "id": "demo-grocery-product-5",
      "name": "Galletas 200 g",
      "description": "Un paquete de 200 g",
      "categoryId": "demo-grocery-category-3",
      "price": 22,
      "stock": 0,
      "available": true,
      "translations": {
        "en": {
          "name": "Cookies 200 g",
          "description": "One 200 g package"
        },
        "pt": {
          "name": "Biscoitos 200 g",
          "description": "Um pacote de 200 g"
        }
      }
    }
  ]
};
  // Expose demo data for store.js to consume (single source of truth)
  window.demoStoresData = demoStores;

  function notifyDemoError(message, type = 'error') {
    try {
      if (typeof window.showNotification === 'function') {
        window.showNotification(message, type);
        return;
      }
      if (typeof window.toast === 'function') {
        window.toast(message, { type });
        return;
      }
    } catch (error) {
      console.warn('Could not display demo notification:', error.message);
    }
    if (typeof console !== 'undefined' && console && console.error) {
      console.error(`[${type}] ${message}`);
    }
  }

  function normalizeDemoLocale(value) {
    const locale = String(value || '').toLowerCase();
    if (locale === 'pt' || locale.startsWith('pt-') || locale.startsWith('pt_')) return 'pt';
    if (locale === 'en' || locale.startsWith('en-') || locale.startsWith('en_')) return 'en';
    return 'es';
  }

  function currentLandingLocale() {
    const path = window.location.pathname.replace(/\/{2,}/g, '/');
    if (path === '/en' || path === '/en/') return 'en';
    if (path === '/pt' || path === '/pt/') return 'pt';
    if (path === '/' || path === '/index.html') return 'es';
    return normalizeDemoLocale(
      document.documentElement.dataset.locale ||
      window.I18N?.currentLanguage ||
      document.documentElement.lang
    );
  }

  // Function to load demo store
  window.loadDemoStore = function(demoType) {
    // Validate demo type
    if (!demoStores[demoType]) {
      console.error(` Invalid demo type: ${demoType}`);
      notifyDemoError(`Demo no válida: ${demoType}`, 'error');
      return;
    }

    const selectedDemo = demoStores[demoType];

    // Store demo data in session storage for the store page to use
    sessionStorage.setItem('demoData', JSON.stringify({
      type: demoType,
      store: selectedDemo
    }));

    // Demo storefronts always live at the root. Carry the landing locale so
    // StoreLocale can select the matching store, category, product, and UI copy.
    const params = new URLSearchParams({ demo: demoType, lang: currentLandingLocale() });
    window.location.href = `/store.html?${params.toString()}`;
  };

  // Function to get demo data (for store.js to use)
  window.getDemoData = function() {
    const demoDataStr = sessionStorage.getItem('demoData');
    if (demoDataStr) {
      try {
        return JSON.parse(demoDataStr);
      } catch (error) {
        console.error('Error parsing demo data:', error);
        return null;
      }
    }
    return null;
  };

  // Function to clear demo data
  window.clearDemoData = function() {
    sessionStorage.removeItem('demoData');
  };
})();
