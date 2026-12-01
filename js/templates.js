// Store Templates System - reviewed Spanish, English and Portuguese starters.
// Provides predefined templates for quick store/menu creation

const STORE_TEMPLATES = {
  // ========== STORE TEMPLATES (10) ==========
  stores: [
    {
      id: 'fashion-women',
      name: 'Moda Femenina',
      description: 'Tienda de ropa y accesorios para mujeres',
      industry: 'Moda',
      theme: 'pink',
      designPreset: 'boutique',
      categories: [
        { name: 'Vestidos', description: 'Vestidos elegantes para toda ocasión' },
        { name: 'Blusas y Tops', description: 'Blusas y tops modernos' },
        { name: 'Pantalones', description: 'Pantalones y jeans' },
        { name: 'Accesorios', description: 'Bolsas, zapatos y accesorios' }
      ],
      products: [
        { name: 'Vestido Casual', categoryIndex: 0, price: 299, description: 'Vestido cómodo para el día a día', imageSearchQuery: 'flowy summer dress mannequin' },
        { name: 'Vestido Elegante', categoryIndex: 0, price: 599, description: 'Vestido elegante para ocasiones especiales', imageSearchQuery: 'elegant evening dress hanger' },
        { name: 'Blusa Básica', categoryIndex: 1, price: 199, description: 'Blusa básica de algodón', imageSearchQuery: 'cotton blouse folded' },
        { name: 'Top Estampado', categoryIndex: 1, price: 249, description: 'Top con estampado moderno', imageSearchQuery: 'printed blouse flat lay' },
        { name: 'Jeans Clásicos', categoryIndex: 2, price: 399, description: 'Jeans clásicos de corte regular', imageSearchQuery: 'denim jeans folded' },
        { name: 'Pantalón de Vestir', categoryIndex: 2, price: 449, description: 'Pantalón elegante para oficina', imageSearchQuery: 'tailored trousers hanger' },
        { name: 'Bolsa de Mano', categoryIndex: 3, price: 349, description: 'Bolsa de mano elegante', imageSearchQuery: 'leather handbag' },
        { name: 'Zapatos de Tacón', categoryIndex: 3, price: 499, description: 'Zapatos de tacón cómodos', imageSearchQuery: 'high heel shoes pair' }
      ]
    },
    {
      id: 'tech-store',
      name: 'Tienda de Tecnología',
      description: 'Smartphones, laptops y accesorios tecnológicos',
      industry: 'Tecnología',
      theme: 'modern',
      designPreset: 'tech',
      categories: [
        { name: 'Smartphones', description: 'Teléfonos inteligentes' },
        { name: 'Laptops', description: 'Computadoras portátiles' },
        { name: 'Accesorios', description: 'Cargadores, auriculares y más' },
        { name: 'Tablets', description: 'Tabletas y dispositivos móviles' }
      ],
      products: [
        { name: 'Smartphone Gama Media', categoryIndex: 0, price: 3999, description: 'Smartphone con excelente relación calidad-precio', imageSearchQuery: 'smartphone screen display' },
        { name: 'Smartphone Gama Alta', categoryIndex: 0, price: 8999, description: 'Smartphone flagship con todas las características', imageSearchQuery: 'flagship smartphone black' },
        { name: 'Laptop Básica', categoryIndex: 1, price: 6999, description: 'Laptop ideal para trabajo y estudio', imageSearchQuery: 'laptop open workspace' },
        { name: 'Laptop Gaming', categoryIndex: 1, price: 14999, description: 'Laptop potente para gaming', imageSearchQuery: 'gaming laptop keyboard' },
        { name: 'Auriculares Inalámbricos', categoryIndex: 2, price: 899, description: 'Auriculares con cancelación de ruido', imageSearchQuery: 'wireless headphones pair' },
        { name: 'Cargador Rápido', categoryIndex: 2, price: 299, description: 'Cargador rápido compatible', imageSearchQuery: 'fast wall charger cable' },
        { name: 'Tablet 10 pulgadas', categoryIndex: 3, price: 2999, description: 'Tablet perfecta para lectura y entretenimiento', imageSearchQuery: 'tablet touchscreen hands' }
      ]
    },
    {
      id: 'beauty-store',
      name: 'Belleza y Cuidado Personal',
      description: 'Productos de belleza y cuidado personal',
      industry: 'Belleza',
      theme: 'rose',
      designPreset: 'boutique',
      categories: [
        { name: 'Maquillaje', description: 'Productos de maquillaje' },
        { name: 'Cuidado Facial', description: 'Cremas y tratamientos faciales' },
        { name: 'Cuidado Capilar', description: 'Shampoos, acondicionadores y tratamientos' },
        { name: 'Fragancias', description: 'Perfumes y colonias' }
      ],
      products: [
        { name: 'Base de Maquillaje', categoryIndex: 0, price: 399, description: 'Base de larga duración', imageSearchQuery: 'makeup foundation bottle' },
        { name: 'Paleta de Sombras', categoryIndex: 0, price: 599, description: 'Paleta con 12 colores', imageSearchQuery: 'eyeshadow palette open' },
        { name: 'Crema Hidratante', categoryIndex: 1, price: 299, description: 'Crema hidratante facial', imageSearchQuery: 'face moisturizer jar' },
        { name: 'Sérum Vitamina C', categoryIndex: 1, price: 499, description: 'Sérum antienvejecimiento', imageSearchQuery: 'serum dropper bottle' },
        { name: 'Shampoo Reparador', categoryIndex: 2, price: 199, description: 'Shampoo para cabello dañado', imageSearchQuery: 'shampoo bottle pump' },
        { name: 'Mascarilla Capilar', categoryIndex: 2, price: 249, description: 'Mascarilla nutritiva', imageSearchQuery: 'hair mask jar' },
        { name: 'Perfume Femenino', categoryIndex: 3, price: 799, description: 'Fragancia elegante y duradera', imageSearchQuery: 'perfume glass bottle' }
      ]
    },
    {
      id: 'home-decor',
      name: 'Hogar y Decoración',
      description: 'Artículos para el hogar y decoración',
      industry: 'Hogar',
      theme: 'dark',
      designPreset: 'wellness',
      categories: [
        { name: 'Decoración', description: 'Elementos decorativos' },
        { name: 'Textiles', description: 'Cortinas, manteles y más' },
        { name: 'Iluminación', description: 'Lámparas y luces' },
        { name: 'Organización', description: 'Organizadores y almacenamiento' }
      ],
      products: [
        { name: 'Cuadro Decorativo', categoryIndex: 0, price: 299, description: 'Cuadro moderno para pared', imageSearchQuery: 'framed canvas artwork' },
        { name: 'Jarrón Decorativo', categoryIndex: 0, price: 199, description: 'Jarrón elegante', imageSearchQuery: 'ceramic vase minimal' },
        { name: 'Cortinas Modernas', categoryIndex: 1, price: 599, description: 'Set de cortinas para ventana', imageSearchQuery: 'linen window curtains' },
        { name: 'Mantel Bordado', categoryIndex: 1, price: 349, description: 'Mantel elegante para mesa', imageSearchQuery: 'embroidered tablecloth white' },
        { name: 'Lámpara de Pie', categoryIndex: 2, price: 799, description: 'Lámpara moderna LED', imageSearchQuery: 'modern floor lamp living room' },
        { name: 'Lámpara de Mesa', categoryIndex: 2, price: 399, description: 'Lámpara decorativa', imageSearchQuery: 'bedside table lamp' },
        { name: 'Organizador de Ropa', categoryIndex: 3, price: 249, description: 'Organizador para closet', imageSearchQuery: 'fabric closet organizer' }
      ]
    },
    {
      id: 'sports-store',
      name: 'Deportes y Fitness',
      description: 'Equipamiento deportivo y fitness',
      industry: 'Deportes',
      theme: 'orange',
      designPreset: 'wellness',
      categories: [
        { name: 'Ropa Deportiva', description: 'Ropa para entrenar' },
        { name: 'Calzado Deportivo', description: 'Tenis y zapatillas' },
        { name: 'Equipamiento', description: 'Pesas, mancuernas y más' },
        { name: 'Accesorios', description: 'Botellas, mochilas y más' }
      ],
      products: [
        { name: 'Playera Deportiva', categoryIndex: 0, price: 299, description: 'Playera transpirable', imageSearchQuery: 'breathable sports t-shirt' },
        { name: 'Pants Deportivos', categoryIndex: 0, price: 399, description: 'Pants cómodos para entrenar', imageSearchQuery: 'athletic training pants' },
        { name: 'Tenis Running', categoryIndex: 1, price: 1299, description: 'Tenis para correr', imageSearchQuery: 'running shoes side view' },
        { name: 'Tenis Crossfit', categoryIndex: 1, price: 1499, description: 'Tenis para entrenamiento', imageSearchQuery: 'cross training shoes gym' },
        { name: 'Mancuernas Ajustables', categoryIndex: 2, price: 899, description: 'Par de mancuernas 10kg', imageSearchQuery: 'adjustable dumbbells pair' },
        { name: 'Colchoneta Yoga', categoryIndex: 2, price: 199, description: 'Colchoneta antideslizante', imageSearchQuery: 'yoga mat rolled' },
        { name: 'Botella Deportiva', categoryIndex: 3, price: 149, description: 'Botella térmica 750ml', imageSearchQuery: 'insulated sport water bottle' }
      ]
    },
    {
      id: 'toys-store',
      name: 'Juguetes y Entretenimiento',
      description: 'Juguetes para niños y entretenimiento',
      industry: 'Juguetes',
      theme: 'yellow',
      designPreset: 'playful',
      categories: [
        { name: 'Juguetes Educativos', description: 'Juguetes que enseñan' },
        { name: 'Muñecas y Figuras', description: 'Muñecas y figuras de acción' },
        { name: 'Juegos de Mesa', description: 'Juegos para toda la familia' },
        { name: 'Exterior', description: 'Juguetes para jugar afuera' }
      ],
      products: [
        { name: 'Rompecabezas 100 piezas', categoryIndex: 0, price: 199, description: 'Rompecabezas educativo', imageSearchQuery: 'colorful jigsaw puzzle pieces' },
        { name: 'Bloques de Construcción', categoryIndex: 0, price: 299, description: 'Set de bloques creativos', imageSearchQuery: 'colorful building blocks' },
        { name: 'Muñeca Articulada', categoryIndex: 1, price: 399, description: 'Muñeca con accesorios', imageSearchQuery: 'poseable doll toy' },
        { name: 'Figura de Acción', categoryIndex: 1, price: 249, description: 'Figura coleccionable', imageSearchQuery: 'action figure collectible' },
        { name: 'Juego de Cartas', categoryIndex: 2, price: 149, description: 'Juego de cartas familiar', imageSearchQuery: 'playing cards deck' },
        { name: 'Ajedrez', categoryIndex: 2, price: 349, description: 'Ajedrez completo', imageSearchQuery: 'wooden chess board set' },
        { name: 'Pelota de Fútbol', categoryIndex: 3, price: 199, description: 'Pelota oficial tamaño 5', imageSearchQuery: 'soccer ball grass' }
      ]
    },
    {
      id: 'art-supplies',
      name: 'Arte y Manualidades',
      description: 'Materiales de arte y manualidades',
      industry: 'Arte',
      theme: 'purple',
      designPreset: 'playful',
      categories: [
        { name: 'Pinturas', description: 'Pinturas y acuarelas' },
        { name: 'Pinceles y Herramientas', description: 'Pinceles y herramientas de arte' },
        { name: 'Papelería', description: 'Lápices, marcadores y más' },
        { name: 'Materiales', description: 'Telas, hilos y materiales' }
      ],
      products: [
        { name: 'Set de Acuarelas', categoryIndex: 0, price: 299, description: 'Set de 12 colores', imageSearchQuery: 'watercolor paint set' },
        { name: 'Pintura Acrílica', categoryIndex: 0, price: 149, description: 'Pintura acrílica 250ml', imageSearchQuery: 'acrylic paint tubes' },
        { name: 'Set de Pinceles', categoryIndex: 1, price: 199, description: 'Set de 10 pinceles', imageSearchQuery: 'paint brushes set' },
        { name: 'Paleta de Pintor', categoryIndex: 1, price: 99, description: 'Paleta de madera', imageSearchQuery: 'wooden painter palette' },
        { name: 'Lápices de Colores', categoryIndex: 2, price: 249, description: 'Set de 24 lápices', imageSearchQuery: 'colored pencils set' },
        { name: 'Marcadores Profesionales', categoryIndex: 2, price: 399, description: 'Set de 12 marcadores', imageSearchQuery: 'professional marker pens' },
        { name: 'Tela para Bordar', categoryIndex: 3, price: 149, description: 'Tela de algodón 1m', imageSearchQuery: 'embroidery fabric hoop' }
      ]
    },
    {
      id: 'health-store',
      name: 'Salud y Bienestar',
      description: 'Productos naturales y suplementos',
      industry: 'Salud',
      theme: 'lime',
      designPreset: 'wellness',
      categories: [
        { name: 'Suplementos', description: 'Vitaminas y suplementos' },
        { name: 'Productos Naturales', description: 'Productos orgánicos' },
        { name: 'Cuidado Personal', description: 'Productos de cuidado natural' },
        { name: 'Fitness', description: 'Productos para fitness' }
      ],
      products: [
        { name: 'Multivitamínico', categoryIndex: 0, price: 399, description: 'Multivitamínico completo', imageSearchQuery: 'multivitamin supplement bottle' },
        { name: 'Vitamina D3', categoryIndex: 0, price: 299, description: 'Vitamina D3 1000 UI', imageSearchQuery: 'vitamin d capsules bottle' },
        { name: 'Miel Orgánica', categoryIndex: 1, price: 199, description: 'Miel pura 500g', imageSearchQuery: 'organic honey jar' },
        { name: 'Aceite de Coco', categoryIndex: 1, price: 249, description: 'Aceite de coco virgen', imageSearchQuery: 'virgin coconut oil jar' },
        { name: 'Jabón Natural', categoryIndex: 2, price: 99, description: 'Jabón artesanal', imageSearchQuery: 'handmade natural soap bars' },
        { name: 'Crema Natural', categoryIndex: 2, price: 199, description: 'Crema hidratante natural', imageSearchQuery: 'natural moisturizing cream jar' },
        { name: 'Proteína en Polvo', categoryIndex: 3, price: 599, description: 'Proteína whey 1kg', imageSearchQuery: 'whey protein powder tub' }
      ]
    },
    {
      id: 'books-store',
      name: 'Libros y Educación',
      description: 'Libros, material educativo y más',
      industry: 'Educación',
      theme: 'indigo',
      designPreset: 'catalog',
      categories: [
        { name: 'Ficción', description: 'Novelas y literatura' },
        { name: 'No Ficción', description: 'Biografías y ensayos' },
        { name: 'Educativos', description: 'Libros educativos' },
        { name: 'Infantiles', description: 'Libros para niños' }
      ],
      products: [
        { name: 'Novela Bestseller', categoryIndex: 0, price: 299, description: 'Novela más vendida', imageSearchQuery: 'bestseller novel cover' },
        { name: 'Clásico Literario', categoryIndex: 0, price: 199, description: 'Clásico de la literatura', imageSearchQuery: 'classic books stack' },
        { name: 'Biografía Inspiradora', categoryIndex: 1, price: 349, description: 'Biografía motivacional', imageSearchQuery: 'hardcover biography book' },
        { name: 'Libro de Negocios', categoryIndex: 1, price: 399, description: 'Guía de negocios', imageSearchQuery: 'business strategy book' },
        { name: 'Libro de Matemáticas', categoryIndex: 2, price: 249, description: 'Libro educativo', imageSearchQuery: 'mathematics textbook' },
        { name: 'Cuento Infantil', categoryIndex: 3, price: 149, description: 'Cuento ilustrado', imageSearchQuery: 'children picture book illustrated' },
        { name: 'Libro Interactivo', categoryIndex: 3, price: 199, description: 'Libro con actividades', imageSearchQuery: 'kids activity book' }
      ]
    },
    {
      id: 'gifts-store',
      name: 'Regalos y Souvenirs',
      description: 'Regalos únicos y souvenirs',
      industry: 'Comercio',
      theme: 'cyan',
      designPreset: 'playful',
      categories: [
        { name: 'Para Él', description: 'Regalos para hombres' },
        { name: 'Para Ella', description: 'Regalos para mujeres' },
        { name: 'Para Niños', description: 'Regalos para niños' },
        { name: 'Hogar', description: 'Regalos para el hogar' }
      ],
      products: [
        { name: 'Reloj Elegante', categoryIndex: 0, price: 799, description: 'Reloj de pulsera elegante', imageSearchQuery: 'elegant wrist watch leather' },
        { name: 'Kit de Afeitado', categoryIndex: 0, price: 499, description: 'Kit completo de afeitado', imageSearchQuery: 'traditional shaving kit set' },
        { name: 'Joyería Fina', categoryIndex: 1, price: 999, description: 'Collar de plata', imageSearchQuery: 'silver necklace jewelry' },
        { name: 'Bolsa de Diseño', categoryIndex: 1, price: 699, description: 'Bolsa elegante', imageSearchQuery: 'designer leather handbag' },
        { name: 'Juguete Educativo', categoryIndex: 2, price: 299, description: 'Juguete didáctico', imageSearchQuery: 'wooden educational toy' },
        { name: 'Set de Pinturas', categoryIndex: 2, price: 199, description: 'Set creativo', imageSearchQuery: 'art paint gift set' },
        { name: 'Vela Aromática', categoryIndex: 3, price: 149, description: 'Vela decorativa', imageSearchQuery: 'scented candle glass jar' }
      ]
    }
  ],

  // ========== RESTAURANT TEMPLATES (10) ==========
  restaurants: [
    {
      id: 'mexican-restaurant',
      name: 'Restaurante Mexicano',
      description: 'Auténtica comida mexicana',
      industry: 'Gastronomía',
      theme: 'red',
      designPreset: 'fresh',
      categories: [
        { name: 'Tacos', description: 'Tacos tradicionales y especiales' },
        { name: 'Platillos Principales', description: 'Platillos típicos mexicanos' },
        { name: 'Antojitos', description: 'Quesadillas, gorditas y más' },
        { name: 'Bebidas', description: 'Aguas frescas y refrescos' }
      ],
      products: [
        { name: 'Tacos al Pastor', categoryIndex: 0, price: 45, description: '3 tacos de pastor con piña', imageSearchQuery: 'al pastor tacos pineapple' },
        { name: 'Tacos de Asada', categoryIndex: 0, price: 50, description: '3 tacos de carne asada', imageSearchQuery: 'grilled beef tacos' },
        { name: 'Mole Poblano', categoryIndex: 1, price: 180, description: 'Pollo con mole poblano', imageSearchQuery: 'mole chicken plate' },
        { name: 'Chiles Rellenos', categoryIndex: 1, price: 150, description: '2 chiles rellenos de queso', imageSearchQuery: 'cheese stuffed peppers' },
        { name: 'Quesadillas', categoryIndex: 2, price: 80, description: '3 quesadillas de queso', imageSearchQuery: 'cheese quesadillas tortilla' },
        { name: 'Gorditas', categoryIndex: 2, price: 60, description: '2 gorditas de chicharrón', imageSearchQuery: 'stuffed corn gorditas' },
        { name: 'Agua de Horchata', categoryIndex: 3, price: 35, description: 'Agua fresca de horchata', imageSearchQuery: 'horchata rice drink glass' }
      ]
    },
    {
      id: 'italian-restaurant',
      name: 'Restaurante Italiano',
      description: 'Auténtica cocina italiana',
      industry: 'Gastronomía',
      theme: 'red',
      designPreset: 'fresh',
      categories: [
        { name: 'Pastas', description: 'Pastas frescas y deliciosas' },
        { name: 'Pizzas', description: 'Pizzas artesanales' },
        { name: 'Ensaladas', description: 'Ensaladas frescas' },
        { name: 'Postres', description: 'Postres italianos' }
      ],
      products: [
        { name: 'Spaghetti Carbonara', categoryIndex: 0, price: 180, description: 'Spaghetti con tocino y crema', imageSearchQuery: 'spaghetti carbonara plate' },
        { name: 'Lasagna', categoryIndex: 0, price: 220, description: 'Lasagna casera', imageSearchQuery: 'homemade lasagna layers' },
        { name: 'Pizza Margherita', categoryIndex: 1, price: 150, description: 'Pizza clásica italiana', imageSearchQuery: 'margherita pizza basil' },
        { name: 'Pizza Pepperoni', categoryIndex: 1, price: 180, description: 'Pizza con pepperoni', imageSearchQuery: 'pepperoni pizza slice' },
        { name: 'Ensalada César', categoryIndex: 2, price: 120, description: 'Ensalada fresca', imageSearchQuery: 'caesar salad croutons' },
        { name: 'Tiramisú', categoryIndex: 3, price: 90, description: 'Postre italiano clásico', imageSearchQuery: 'tiramisu cocoa dessert' }
      ]
    },
    {
      id: 'cafe',
      name: 'Cafetería',
      description: 'Café, pasteles y más',
      industry: 'Gastronomía',
      theme: 'orange',
      designPreset: 'fresh',
      categories: [
        { name: 'Cafés', description: 'Cafés especiales' },
        { name: 'Pasteles', description: 'Pasteles y postres' },
        { name: 'Bebidas Frías', description: 'Frappés y bebidas frías' },
        { name: 'Desayunos', description: 'Desayunos completos' }
      ],
      products: [
        { name: 'Café Americano', categoryIndex: 0, price: 35, description: 'Café americano caliente', imageSearchQuery: 'black coffee ceramic cup' },
        { name: 'Cappuccino', categoryIndex: 0, price: 45, description: 'Cappuccino con espuma', imageSearchQuery: 'cappuccino milk foam art' },
        { name: 'Pastel de Chocolate', categoryIndex: 1, price: 60, description: 'Rebanada de pastel', imageSearchQuery: 'chocolate cake slice' },
        { name: 'Cheesecake', categoryIndex: 1, price: 70, description: 'Cheesecake cremoso', imageSearchQuery: 'creamy cheesecake slice' },
        { name: 'Frappé de Vainilla', categoryIndex: 2, price: 55, description: 'Frappé cremoso', imageSearchQuery: 'vanilla frappe whipped cream' },
        { name: 'Desayuno Continental', categoryIndex: 3, price: 120, description: 'Desayuno completo', imageSearchQuery: 'continental breakfast tray' }
      ]
    },
    {
      id: 'sushi-restaurant',
      name: 'Restaurante de Sushi',
      description: 'Sushi fresco y delicioso',
      industry: 'Gastronomía',
      theme: 'modern',
      designPreset: 'fresh',
      categories: [
        { name: 'Rolls', description: 'Rolls de sushi' },
        { name: 'Nigiri', description: 'Nigiri y sashimi' },
        { name: 'Bebidas', description: 'Bebidas japonesas' },
        { name: 'Combos', description: 'Combos especiales' }
      ],
      products: [
        { name: 'California Roll', categoryIndex: 0, price: 120, description: '6 piezas de California roll', imageSearchQuery: 'california roll sushi' },
        { name: 'Dragon Roll', categoryIndex: 0, price: 180, description: '8 piezas de dragon roll', imageSearchQuery: 'dragon roll sushi plate' },
        { name: 'Nigiri de Salmón', categoryIndex: 1, price: 80, description: '2 piezas de nigiri', imageSearchQuery: 'salmon nigiri sushi' },
        { name: 'Sashimi Mixto', categoryIndex: 1, price: 200, description: 'Sashimi variado', imageSearchQuery: 'sashimi platter fresh' },
        { name: 'Té Verde', categoryIndex: 2, price: 30, description: 'Té verde caliente', imageSearchQuery: 'green tea ceramic cup' },
        { name: 'Combo para 2', categoryIndex: 3, price: 350, description: 'Combo completo para 2 personas', imageSearchQuery: 'sushi platter for two' }
      ]
    },
    {
      id: 'bbq-restaurant',
      name: 'Restaurante BBQ',
      description: 'Carnes a la parrilla',
      industry: 'Gastronomía',
      theme: 'red',
      designPreset: 'fresh',
      categories: [
        { name: 'Carnes', description: 'Cortes de carne' },
        { name: 'Acompañamientos', description: 'Guarniciones' },
        { name: 'Hamburguesas', description: 'Hamburguesas artesanales' },
        { name: 'Bebidas', description: 'Refrescos y cervezas' }
      ],
      products: [
        { name: 'Ribeye', categoryIndex: 0, price: 350, description: 'Corte ribeye 300g', imageSearchQuery: 'grilled ribeye steak' },
        { name: 'Costillas BBQ', categoryIndex: 0, price: 280, description: 'Costillas a la parrilla', imageSearchQuery: 'glazed barbecue ribs' },
        { name: 'Papas a la Francesa', categoryIndex: 1, price: 60, description: 'Porción de papas', imageSearchQuery: 'french fries portion' },
        { name: 'Ensalada de Col', categoryIndex: 1, price: 50, description: 'Ensalada fresca', imageSearchQuery: 'creamy coleslaw bowl' },
        { name: 'Hamburguesa Clásica', categoryIndex: 2, price: 120, description: 'Hamburguesa con papas', imageSearchQuery: 'beef burger brioche bun' },
        { name: 'Cerveza Artesanal', categoryIndex: 3, price: 80, description: 'Cerveza local', imageSearchQuery: 'craft beer glass amber' }
      ]
    },
    {
      id: 'vegetarian-restaurant',
      name: 'Restaurante Vegetariano',
      description: 'Comida vegetariana saludable',
      industry: 'Gastronomía',
      theme: 'dark',
      designPreset: 'fresh',
      categories: [
        { name: 'Ensaladas', description: 'Ensaladas frescas' },
        { name: 'Platillos Principales', description: 'Platillos vegetarianos' },
        { name: 'Smoothies', description: 'Smoothies naturales' },
        { name: 'Postres', description: 'Postres saludables' }
      ],
      products: [
        { name: 'Ensalada Mediterránea', categoryIndex: 0, price: 120, description: 'Ensalada con aceitunas', imageSearchQuery: 'mediterranean salad olives feta' },
        { name: 'Ensalada de Quinoa', categoryIndex: 0, price: 140, description: 'Ensalada nutritiva', imageSearchQuery: 'quinoa vegetable salad bowl' },
        { name: 'Curry Vegetariano', categoryIndex: 1, price: 160, description: 'Curry de verduras', imageSearchQuery: 'vegetable curry rice bowl' },
        { name: 'Bowl de Buddha', categoryIndex: 1, price: 150, description: 'Bowl nutritivo', imageSearchQuery: 'buddha bowl vegetables grains' },
        { name: 'Smoothie Verde', categoryIndex: 2, price: 70, description: 'Smoothie de espinaca', imageSearchQuery: 'green spinach smoothie glass' },
        { name: 'Pastel Vegano', categoryIndex: 3, price: 80, description: 'Pastel sin lácteos', imageSearchQuery: 'vegan cake slice berries' }
      ]
    },
    {
      id: 'seafood-restaurant',
      name: 'Mariscos y Pescados',
      description: 'Mariscos frescos',
      industry: 'Gastronomía',
      theme: 'cyan',
      designPreset: 'fresh',
      categories: [
        { name: 'Ceviches', description: 'Ceviches frescos' },
        { name: 'Pescados', description: 'Pescados a la parrilla' },
        { name: 'Mariscos', description: 'Camarones y langostas' },
        { name: 'Bebidas', description: 'Bebidas refrescantes' }
      ],
      products: [
        { name: 'Ceviche de Pescado', categoryIndex: 0, price: 150, description: 'Ceviche fresco', imageSearchQuery: 'fish ceviche lime onion' },
        { name: 'Ceviche de Camarón', categoryIndex: 0, price: 180, description: 'Ceviche de camarón', imageSearchQuery: 'shrimp ceviche cocktail' },
        { name: 'Pescado a la Talla', categoryIndex: 1, price: 250, description: 'Pescado entero', imageSearchQuery: 'grilled whole fish plate' },
        { name: 'Camarones al Ajillo', categoryIndex: 2, price: 220, description: 'Camarones grandes', imageSearchQuery: 'garlic butter shrimp plate' },
        { name: 'Agua de Jamaica', categoryIndex: 3, price: 35, description: 'Agua fresca', imageSearchQuery: 'hibiscus agua fresca glass' }
      ]
    },
    {
      id: 'fast-food',
      name: 'Comida Rápida',
      description: 'Hamburguesas, papas y más',
      industry: 'Gastronomía',
      theme: 'yellow',
      designPreset: 'fresh',
      categories: [
        { name: 'Hamburguesas', description: 'Hamburguesas deliciosas' },
        { name: 'Papas y Aros', description: 'Acompañamientos' },
        { name: 'Bebidas', description: 'Refrescos y malteadas' },
        { name: 'Combos', description: 'Combos económicos' }
      ],
      products: [
        { name: 'Hamburguesa Clásica', categoryIndex: 0, price: 80, description: 'Hamburguesa con papas', imageSearchQuery: 'beef burger brioche bun' },
        { name: 'Hamburguesa Doble', categoryIndex: 0, price: 120, description: 'Hamburguesa doble carne', imageSearchQuery: 'double cheeseburger stacked' },
        { name: 'Papas a la Francesa', categoryIndex: 1, price: 40, description: 'Porción grande', imageSearchQuery: 'french fries portion' },
        { name: 'Aros de Cebolla', categoryIndex: 1, price: 50, description: '6 aros de cebolla', imageSearchQuery: 'crispy onion rings basket' },
        { name: 'Malteada de Chocolate', categoryIndex: 2, price: 60, description: 'Malteada cremosa', imageSearchQuery: 'chocolate milkshake whipped' },
        { name: 'Combo #1', categoryIndex: 3, price: 150, description: 'Hamburguesa, papas y refresco', imageSearchQuery: 'burger fries soda combo tray' }
      ]
    },
    {
      id: 'breakfast-restaurant',
      name: 'Desayunos y Brunch',
      description: 'Desayunos deliciosos',
      industry: 'Gastronomía',
      theme: 'orange',
      designPreset: 'fresh',
      categories: [
        { name: 'Desayunos', description: 'Desayunos completos' },
        { name: 'Huevos', description: 'Platillos con huevo' },
        { name: 'Hotcakes y Waffles', description: 'Dulces del desayuno' },
        { name: 'Bebidas', description: 'Cafés y jugos' }
      ],
      products: [
        { name: 'Desayuno Americano', categoryIndex: 0, price: 150, description: 'Huevos, tocino, pan', imageSearchQuery: 'american breakfast eggs bacon' },
        { name: 'Desayuno Mexicano', categoryIndex: 0, price: 120, description: 'Huevos, frijoles, tortillas', imageSearchQuery: 'mexican breakfast eggs beans' },
        { name: 'Huevos Rancheros', categoryIndex: 1, price: 100, description: 'Huevos con salsa', imageSearchQuery: 'huevos rancheros salsa' },
        { name: 'Hotcakes', categoryIndex: 2, price: 80, description: '3 hotcakes con miel', imageSearchQuery: 'pancakes stack honey' },
        { name: 'Café de Olla', categoryIndex: 3, price: 35, description: 'Café tradicional', imageSearchQuery: 'clay pot mexican coffee' }
      ]
    },
    {
      id: 'dessert-shop',
      name: 'Postres y Dulces',
      description: 'Postres deliciosos',
      industry: 'Gastronomía',
      theme: 'pink',
      designPreset: 'fresh',
      categories: [
        { name: 'Pasteles', description: 'Pasteles y tortas' },
        { name: 'Helados', description: 'Helados artesanales' },
        { name: 'Galletas', description: 'Galletas caseras' },
        { name: 'Bebidas', description: 'Bebidas dulces' }
      ],
      products: [
        { name: 'Pastel de Chocolate', categoryIndex: 0, price: 200, description: 'Pastel completo', imageSearchQuery: 'chocolate cake slice' },
        { name: 'Tres Leches', categoryIndex: 0, price: 180, description: 'Pastel tres leches', imageSearchQuery: 'tres leches cake slice' },
        { name: 'Helado de Vainilla', categoryIndex: 1, price: 60, description: '2 bolas de helado', imageSearchQuery: 'vanilla ice cream scoops' },
        { name: 'Helado de Fresa', categoryIndex: 1, price: 60, description: '2 bolas de helado', imageSearchQuery: 'strawberry ice cream scoops' },
        { name: 'Galletas de Chocolate', categoryIndex: 2, price: 80, description: '6 galletas caseras', imageSearchQuery: 'chocolate chip cookies stack' },
        { name: 'Frappé', categoryIndex: 3, price: 70, description: 'Frappé cremoso', imageSearchQuery: 'blended iced frappe glass' }
      ]
    }
  ]
};

STORE_TEMPLATES.stores.push({
  id: 'grocery', name: 'Abarrotes del Barrio',
  description: 'Productos empacados para recoger o recibir a domicilio. Catálogo de ejemplo: revisa precios y existencias antes de publicar.',
  industry: 'Comercio', theme: 'yellow', designPreset: 'abarrotes',
  categories: [
    { name: 'Despensa', description: 'Arroz, frijoles y productos básicos' },
    { name: 'Bebidas', description: 'Agua y bebidas empacadas' },
    { name: 'Hogar', description: 'Productos esenciales para el hogar' },
    { name: 'Botanas', description: 'Galletas y botanas empacadas' }
  ],
  products: [
    { name: 'Arroz 1 kg', description: 'Una bolsa sellada de 1 kg', categoryIndex: 0, price: 32, stock: 12, imageSearchQuery: 'white rice sealed bag' },
    { name: 'Frijol 900 g', description: 'Una bolsa sellada de 900 g', categoryIndex: 0, price: 38, stock: 8, imageSearchQuery: 'dry beans sealed bag' },
    { name: 'Agua 1 L', description: 'Una botella de 1 L', categoryIndex: 1, price: 15, stock: 24, imageSearchQuery: 'bottled water clear' },
    { name: 'Leche 1 L', description: 'Un envase de 1 L', categoryIndex: 1, price: 28, stock: 6, imageSearchQuery: 'milk carton package' },
    { name: 'Jabón para Trastes 750 ml', description: 'Una botella de 750 ml', categoryIndex: 2, price: 35, stock: 4, imageSearchQuery: 'dish soap bottle' },
    { name: 'Galletas 200 g', description: 'Un paquete de 200 g', categoryIndex: 3, price: 22, stock: 10, imageSearchQuery: 'packaged cookies snacks' }
  ]
});

STORE_TEMPLATES.stores.push({
  id: 'hardware', name: 'Ferretería del Barrio',
  description: 'Herramientas, tornillería, plomería y pintura. Catálogo de ejemplo: confirma medidas, compatibilidad, precios y existencias antes de publicar.',
  industry: 'Comercio', theme: 'orange', designPreset: 'catalog',
  categories: [
    { name: 'Herramientas', description: 'Herramientas manuales para mantenimiento y reparación' },
    { name: 'Tornillería y Fijación', description: 'Tornillos, taquetes y accesorios de fijación' },
    { name: 'Plomería', description: 'Conexiones y consumibles para instalaciones de agua' },
    { name: 'Pintura y Accesorios', description: 'Brochas, rodillos y accesorios para pintar' }
  ],
  products: [
    { name: 'Martillo de Uña 16 oz', description: 'Una pieza de 16 oz. Confirma el material del mango antes de comprar.', categoryIndex: 0, price: 165, imageSearchQuery: 'steel claw hammer' },
    { name: 'Juego de Desarmadores 6 Piezas', description: 'Un juego de 6 piezas. Confirma las puntas y medidas incluidas.', categoryIndex: 0, price: 195, imageSearchQuery: 'screwdriver set pieces' },
    { name: 'Tornillo para Madera 1 pulgada, 100 Piezas', description: 'Una caja de 100 piezas de 1 pulgada. Confirma calibre y tipo de cabeza.', categoryIndex: 1, price: 65, imageSearchQuery: 'wood screws box assortment' },
    { name: 'Taquete de Nylon 1/4 pulgada, 50 Piezas', description: 'Una bolsa de 50 piezas. Confirma el sustrato y tornillo adecuados para tu instalación.', categoryIndex: 1, price: 45, imageSearchQuery: 'nylon wall plugs bag' },
    { name: 'Codo PVC 90° de 1/2 pulgada', description: 'Una conexión de 90 grados. Confirma diámetro, tipo de unión y presión de trabajo.', categoryIndex: 2, price: 12, imageSearchQuery: 'pvc elbow pipe fitting' },
    { name: 'Cinta Selladora 1/2 pulgada × 10 m', description: 'Un rollo de 10 m para roscas. Confirma compatibilidad con el uso previsto.', categoryIndex: 2, price: 18, imageSearchQuery: 'thread seal tape roll' },
    { name: 'Brocha de 2 pulgadas', description: 'Una brocha de 2 pulgadas. Confirma compatibilidad con la pintura elegida.', categoryIndex: 3, price: 42, imageSearchQuery: 'paintbrush wooden handle' },
    { name: 'Rodillo de 9 pulgadas', description: 'Un rodillo de 9 pulgadas. Confirma el tipo de superficie y si incluye maneral.', categoryIndex: 3, price: 85, imageSearchQuery: 'paint roller sleeve' }
  ]
});

STORE_TEMPLATES.stores.push({
  id: 'mascotas', name: 'Mascotas y Accesorios',
  description: 'Alimentos y accesorios para perros y gatos. Catálogo de ejemplo: confirma talla, edad y existencias antes de publicar.',
  industry: 'Comercio', theme: 'orange', designPreset: 'playful',
  categories: [
    { name: 'Alimentos', description: 'Alimento seco para perros y gatos' },
    { name: 'Accesorios', description: 'Collares, correas y camas' },
    { name: 'Aseo e Higiene', description: 'Shampoos y cuidado en casa' },
    { name: 'Juguetes', description: 'Juguetes para morder y jugar' }
  ],
  products: [
    { name: 'Alimento para Perro 3 kg', description: 'Una bolsa de 3 kg. Confirma la edad y el tamaño de tu mascota antes de comprar.', categoryIndex: 0, price: 289, imageSearchQuery: 'dog food bag kibble' },
    { name: 'Alimento para Gato 1.5 kg', description: 'Una bolsa de 1.5 kg. Confirma la edad de tu gato antes de comprar.', categoryIndex: 0, price: 189, imageSearchQuery: 'cat food bag' },
    { name: 'Collar para Perro Talla M', description: 'Un collar ajustable talla M. Confirma la medida del cuello antes de comprar.', categoryIndex: 1, price: 120, imageSearchQuery: 'dog collar medium' },
    { name: 'Cama para Mascota', description: 'Una cama acolchada. Confirma las medidas antes de comprar.', categoryIndex: 1, price: 349, imageSearchQuery: 'pet bed cushion' },
    { name: 'Shampoo para Mascotas 500 ml', description: 'Una botella de 500 ml. Confirma el tipo de piel de tu mascota.', categoryIndex: 2, price: 99, imageSearchQuery: 'pet shampoo bottle' },
    { name: 'Juguete para Masticar', description: 'Un juguete de hule resistente. Confirma el tamaño recomendado.', categoryIndex: 3, price: 85, imageSearchQuery: 'dog chew toy rubber' }
  ]
});

STORE_TEMPLATES.stores.push({
  id: 'papeleria', name: 'Papelería y Escritorio',
  description: 'Material escolar y de oficina. Catálogo de ejemplo: confirma rayado, medidas y existencias antes de publicar.',
  industry: 'Comercio', theme: 'indigo', designPreset: 'catalog',
  categories: [
    { name: 'Cuadernos', description: 'Cuadernos y libretas' },
    { name: 'Escritura', description: 'Bolígrafos, lápices y corrección' },
    { name: 'Oficina', description: 'Organización y resmas' },
    { name: 'Escolar', description: 'Útiles para la escuela' }
  ],
  products: [
    { name: 'Cuaderno Profesional 100 hojas', description: 'Cuaderno de 100 hojas. Confirma el tipo de rayado antes de comprar.', categoryIndex: 0, price: 45, imageSearchQuery: 'notebook spiral lined' },
    { name: 'Libreta Cosida 80 hojas', description: 'Una libreta de 80 hojas. Confirma el tamaño antes de comprar.', categoryIndex: 0, price: 32, imageSearchQuery: 'sewn notebook journal' },
    { name: 'Bolígrafos 12 piezas', description: 'Una caja de 12 bolígrafos. Confirma el color de tinta.', categoryIndex: 1, price: 65, imageSearchQuery: 'ballpoint pens box' },
    { name: 'Lápices HB docena', description: 'Una docena de lápices HB. Confirma si incluyen goma.', categoryIndex: 1, price: 55, imageSearchQuery: 'hb pencils dozen' },
    { name: 'Resma Papel Carta 500 hojas', description: 'Una resma de 500 hojas tamaño carta. Confirma el gramaje antes de comprar.', categoryIndex: 2, price: 210, imageSearchQuery: 'paper ream letter size' },
    { name: 'Tijeras Escolares', description: 'Unas tijeras de punta redonda. Confirma la talla antes de comprar.', categoryIndex: 3, price: 38, imageSearchQuery: 'school scissors kids' }
  ]
});

STORE_TEMPLATES.stores.push({
  id: 'vinateria', name: 'Vinatería y Licores',
  description: 'Vinos, cervezas y licores. Venta solo para mayores de edad. Catálogo de ejemplo: confirma añada, contenido y existencias antes de publicar.',
  industry: 'Comercio', theme: 'red', designPreset: 'premium',
  categories: [
    { name: 'Vinos Tintos', description: 'Tintos reserva y jóvenes' },
    { name: 'Vinos Blancos y Espumosos', description: 'Blancos, espumosos y rosados' },
    { name: 'Cervezas', description: 'Cervezas artesanales e importadas' },
    { name: 'Licores y Aperitivos', description: 'Destilados y aperitivos' }
  ],
  products: [
    { name: 'Vino Tinto Reserva 750 ml', description: 'Una botella de 750 ml. Venta solo para mayores de edad. Confirma la añada antes de comprar.', categoryIndex: 0, price: 349, imageSearchQuery: 'red wine bottle reserve' },
    { name: 'Vino Blanco 750 ml', description: 'Una botella de 750 ml. Venta solo para mayores de edad. Confirma la uva antes de comprar.', categoryIndex: 1, price: 289, imageSearchQuery: 'white wine bottle' },
    { name: 'Vino Espumoso 750 ml', description: 'Una botella de 750 ml. Venta solo para mayores de edad. Confirma el dulzor antes de comprar.', categoryIndex: 1, price: 329, imageSearchQuery: 'sparkling wine bottle' },
    { name: 'Cerveza Artesanal 355 ml', description: 'Una botella de 355 ml. Venta solo para mayores de edad. Confirma el estilo antes de comprar.', categoryIndex: 2, price: 65, imageSearchQuery: 'craft beer bottle' },
    { name: 'Tequila 100% Agave 700 ml', description: 'Una botella de 700 ml. Venta solo para mayores de edad. Confirma la categoría antes de comprar.', categoryIndex: 3, price: 549, imageSearchQuery: 'tequila bottle agave' },
    { name: 'Mezcal Artesanal 750 ml', description: 'Una botella de 750 ml. Venta solo para mayores de edad. Confirma el tipo de agave antes de comprar.', categoryIndex: 3, price: 649, imageSearchQuery: 'mezcal bottle artisanal' }
  ]
});

STORE_TEMPLATES.restaurants.push({
  id: 'estetica', name: 'Estética y Servicios',
  description: 'Menú de servicios de estética y cuidado personal. Agenda por WhatsApp. Precios de ejemplo: confirma duración y costo final antes de la cita.',
  industry: 'Belleza', theme: 'pink', designPreset: 'boutique',
  categories: [
    { name: 'Cortes y Estilo', description: 'Cortes para dama y caballero' },
    { name: 'Color', description: 'Tintes, reflejos y retoques' },
    { name: 'Uñas', description: 'Manicure y pedicure' },
    { name: 'Tratamientos', description: 'Tratamientos capilares y de piel' }
  ],
  products: [
    { name: 'Corte de Dama', description: 'Incluye lavado y secado. Duración aproximada de 45 minutos.', categoryIndex: 0, price: 250, imageSearchQuery: 'hair salon haircut woman' },
    { name: 'Corte de Caballero', description: 'Incluye lavado y peinado. Duración aproximada de 30 minutos.', categoryIndex: 0, price: 180, imageSearchQuery: 'barber haircut man' },
    { name: 'Tinte Completo', description: 'El precio final depende del largo y el producto. Se confirma el costo antes de comenzar.', categoryIndex: 1, price: 850, imageSearchQuery: 'hair coloring salon' },
    { name: 'Manicure', description: 'Incluye limado y esmaltado. Duración aproximada de 45 minutos.', categoryIndex: 2, price: 200, imageSearchQuery: 'manicure nails salon' },
    { name: 'Pedicure', description: 'Incluye cuidado y esmaltado. Duración aproximada de 60 minutos.', categoryIndex: 2, price: 260, imageSearchQuery: 'pedicure salon' },
    { name: 'Tratamiento Capilar', description: 'Sesión de 60 minutos. Se confirma el tipo de tratamiento recomendado en la cita.', categoryIndex: 3, price: 480, imageSearchQuery: 'hair treatment salon' }
  ]
});

// Each row is name|description; order follows the unchanged base catalog.
const TEMPLATE_LOCALE_COPY = {
  "en": {
    "hardware": [
      "Neighborhood Hardware Store",
      "Tools, fasteners, plumbing and painting supplies. Example catalog: confirm dimensions, compatibility, prices and stock before publishing.",
      "Tools|Hand tools for maintenance and repairs;Fasteners and Fixings|Screws, wall plugs and fixing accessories;Plumbing|Fittings and supplies for water installations;Painting Supplies|Brushes, rollers and painting accessories",
      "16 oz Claw Hammer|One 16 oz hammer. Confirm the handle material before buying.;6-piece Screwdriver Set|One set of 6 pieces. Confirm the included tips and sizes.;1-inch Wood Screws, 100 Pieces|One box of 100 screws measuring 1 inch. Confirm gauge and head type.;1/4-inch Nylon Wall Plugs, 50 Pieces|One bag of 50 plugs. Confirm the suitable wall material and screw for your installation.;1/2-inch PVC 90° Elbow|One 90-degree fitting. Confirm diameter, connection type and working pressure.;1/2-inch × 10 m Thread Seal Tape|One 10 m roll for threaded joints. Confirm compatibility with the intended use.;2-inch Paintbrush|One 2-inch brush. Confirm compatibility with your chosen paint.;9-inch Paint Roller|One 9-inch roller. Confirm the surface type and whether a handle is included."
    ],
    "fashion-women": [
      "Women’s Fashion",
      "Clothing and accessories for women",
      "Dresses|Dresses for every occasion;Blouses and Tops|Everyday blouses and tops;Pants|Pants and jeans;Accessories|Bags and shoes",
      "Casual Dress|Comfortable dress for everyday wear;Evening Dress|Elegant dress for special occasions;Basic Blouse|Simple cotton blouse;Printed Top|Top with a modern print;Classic Jeans|Regular-fit jeans;Dress Pants|Smart pants for the office;Handbag|Elegant everyday handbag;High Heels|Comfortable heeled shoes"
    ],
    "tech-store": [
      "Technology Store",
      "Phones, laptops and technology accessories",
      "Smartphones|Mobile phones;Laptops|Portable computers;Accessories|Chargers and headphones;Tablets|Tablets and mobile devices",
      "Midrange Smartphone|Smartphone with balanced features and price;Premium Smartphone|Smartphone with advanced features;Everyday Laptop|Laptop for work and study;Gaming Laptop|Powerful laptop for games;Wireless Headphones|Headphones with noise cancellation;Fast Charger|Compatible fast charger;10-inch Tablet|Tablet for reading and entertainment"
    ],
    "beauty-store": [
      "Beauty and Personal Care",
      "Beauty and personal care products",
      "Makeup|Makeup products;Skin Care|Creams and facial care;Hair Care|Shampoos and conditioners;Fragrances|Perfumes and colognes",
      "Makeup Foundation|Long-wear foundation;Eyeshadow Palette|Palette with 12 colors;Moisturizing Cream|Facial moisturizer;Vitamin C Serum|Vitamin C facial serum;Repair Shampoo|Shampoo for damaged hair;Hair Mask|Nourishing hair mask;Women’s Perfume|Elegant fragrance"
    ],
    "home-decor": [
      "Home and Decor",
      "Home accessories and decoration",
      "Decor|Decorative accessories;Textiles|Curtains and table linens;Lighting|Lamps and lighting;Organization|Storage and organizers",
      "Wall Art|Modern framed wall art;Decorative Vase|Elegant decorative vase;Modern Curtains|Curtain set for the home;Embroidered Tablecloth|Elegant embroidered tablecloth;Floor Lamp|Modern LED floor lamp;Table Lamp|Decorative table lamp;Clothing Organizer|Closet organizer"
    ],
    "sports-store": [
      "Sports and Fitness",
      "Sports clothing and fitness equipment",
      "Sportswear|Clothing for training;Sports Shoes|Shoes for exercise;Equipment|Weights and training equipment;Accessories|Bottles and bags",
      "Sports T-shirt|Breathable training shirt;Training Pants|Comfortable pants for exercise;Running Shoes|Shoes for running;Training Shoes|Shoes for varied workouts;Adjustable Dumbbells|Pair of 10 kg dumbbells;Yoga Mat|Non-slip exercise mat;Sports Bottle|750 ml insulated bottle"
    ],
    "toys-store": [
      "Toys and Games",
      "Toys for children and family entertainment",
      "Educational Toys|Learn through play;Dolls and Figures|Dolls and action figures;Board Games|Games for the whole family;Outdoor Play|Outdoor toys",
      "100-piece Puzzle|Educational jigsaw puzzle;Building Blocks|Creative building block set;Posable Doll|Doll with accessories;Action Figure|Collectible figure;Card Game|Card game for the family;Chess Set|Complete chess set;Soccer Ball|Size 5 soccer ball"
    ],
    "art-supplies": [
      "Arts and Crafts",
      "Materials for art and craft projects",
      "Paints|Paints and watercolors;Brushes and Tools|Tools for creating art;Stationery|Pencils and markers;Materials|Fabric and thread",
      "Watercolor Set|Set of 12 colors;Acrylic Paint|250 ml acrylic paint;Brush Set|Set of 10 brushes;Artist Palette|Wooden paint palette;Colored Pencils|Set of 24 pencils;Professional Markers|Set of 12 markers;Embroidery Fabric|1 m of cotton fabric"
    ],
    "health-store": [
      "Health and Wellness",
      "Personal care products and supplements",
      "Supplements|Vitamins and supplements;Natural Products|Everyday natural products;Personal Care|Personal care essentials;Fitness|Fitness products",
      "Multivitamin|Multivitamin supplement;Vitamin D3|Vitamin D3, 1000 IU;Organic Honey|500 g of pure honey;Coconut Oil|Virgin coconut oil;Natural Soap|Handmade soap;Natural Cream|Natural moisturizing cream;Protein Powder|1 kg of whey protein"
    ],
    "books-store": [
      "Books and Education",
      "Books and educational materials",
      "Fiction|Novels and literature;Nonfiction|Biographies and essays;Education|Educational books;Children’s Books|Books for children",
      "Bestselling Novel|Popular fiction novel;Literary Classic|Classic work of literature;Inspiring Biography|Biography of an inspiring life;Business Book|Practical business guide;Mathematics Book|Educational mathematics book;Children’s Story|Illustrated storybook;Activity Book|Book with interactive activities"
    ],
    "gifts-store": [
      "Gifts and Souvenirs",
      "Gifts for special occasions",
      "For Him|Gift ideas for men;For Her|Gift ideas for women;For Children|Gift ideas for children;Home|Gifts for the home",
      "Elegant Watch|Elegant wristwatch;Shaving Kit|Complete shaving kit;Silver Necklace|Silver necklace for gifting;Designer Bag|Elegant handbag;Educational Toy|Toy for learning through play;Painting Set|Creative painting set;Scented Candle|Decorative scented candle"
    ],
    "mexican-restaurant": [
      "Mexican Restaurant",
      "Traditional Mexican cooking",
      "Tacos|Traditional and specialty tacos;Main Dishes|Mexican main dishes;Snacks|Quesadillas and gorditas;Drinks|Fresh drinks and sodas",
      "Al Pastor Tacos|3 marinated pork tacos with pineapple;Grilled Beef Tacos|3 tacos with grilled beef;Mole Poblano|Chicken with poblano mole sauce;Stuffed Peppers|2 peppers filled with cheese;Quesadillas|3 cheese quesadillas;Gorditas|2 gorditas with pork filling;Horchata|Traditional rice and cinnamon drink"
    ],
    "italian-restaurant": [
      "Italian Restaurant",
      "Traditional Italian cooking",
      "Pasta|Fresh pasta dishes;Pizza|Handmade pizzas;Salads|Fresh salads;Desserts|Italian desserts",
      "Spaghetti Carbonara|Spaghetti with bacon and cream;Lasagna|Homemade lasagna;Margherita Pizza|Classic Italian pizza;Pepperoni Pizza|Pizza topped with pepperoni;Caesar Salad|Fresh Caesar salad;Tiramisu|Classic Italian dessert"
    ],
    "cafe": [
      "Coffee Shop",
      "Coffee, cakes and breakfast",
      "Coffee|Specialty coffees;Cakes|Cakes and desserts;Cold Drinks|Frappés and cold drinks;Breakfast|Breakfast meals",
      "Americano|Hot Americano coffee;Cappuccino|Cappuccino with milk foam;Chocolate Cake|Slice of chocolate cake;Cheesecake|Creamy cheesecake;Vanilla Frappé|Creamy vanilla frappé;Continental Breakfast|Complete continental breakfast"
    ],
    "sushi-restaurant": [
      "Sushi Restaurant",
      "Fresh sushi and Japanese dishes",
      "Rolls|Sushi rolls;Nigiri|Nigiri and sashimi;Drinks|Japanese drinks;Combos|Combination meals",
      "California Roll|6 pieces of California roll;Dragon Roll|8 pieces of dragon roll;Salmon Nigiri|2 pieces of salmon nigiri;Mixed Sashimi|Selection of sashimi;Green Tea|Hot green tea;Combo for Two|Complete combo for two people"
    ],
    "bbq-restaurant": [
      "BBQ Restaurant",
      "Grilled meats and classic sides",
      "Meats|Cuts of meat;Sides|Side dishes;Burgers|Handmade burgers;Drinks|Sodas and beers",
      "Ribeye|300 g ribeye steak;BBQ Ribs|Grilled barbecue ribs;French Fries|Portion of fries;Coleslaw|Fresh cabbage salad;Classic Burger|Burger served with fries;Craft Beer|Local craft beer"
    ],
    "vegetarian-restaurant": [
      "Vegetarian Restaurant",
      "Vegetarian meals and fresh ingredients",
      "Salads|Fresh salads;Main Dishes|Vegetarian main dishes;Smoothies|Fruit and vegetable smoothies;Desserts|Vegetarian desserts",
      "Mediterranean Salad|Salad with olives;Quinoa Salad|Salad with quinoa;Vegetable Curry|Curry with vegetables;Buddha Bowl|Bowl of vegetables and grains;Green Smoothie|Smoothie with spinach;Vegan Cake|Cake made without dairy"
    ],
    "seafood-restaurant": [
      "Fish and Seafood",
      "Fresh fish and seafood dishes",
      "Ceviche|Fresh ceviche dishes;Fish|Grilled fish;Seafood|Shrimp and lobster;Drinks|Refreshing drinks",
      "Fish Ceviche|Fresh fish ceviche;Shrimp Ceviche|Ceviche prepared with shrimp;Grilled Whole Fish|Whole fish grilled with seasoning;Garlic Shrimp|Large shrimp with garlic;Hibiscus Drink|Refreshing hibiscus drink"
    ],
    "fast-food": [
      "Burgers and Fast Food",
      "Burgers, fries and combination meals",
      "Burgers|Freshly prepared burgers;Fries and Rings|Side dishes;Drinks|Sodas and milkshakes;Combos|Combination meals",
      "Classic Burger|Burger served with fries;Double Burger|Burger with two beef patties;French Fries|Large portion of fries;Onion Rings|6 onion rings;Chocolate Milkshake|Creamy chocolate milkshake;Combo #1|Burger, fries and a soda"
    ],
    "breakfast-restaurant": [
      "Breakfast and Brunch",
      "Breakfast favorites",
      "Breakfast|Complete breakfast meals;Eggs|Egg dishes;Pancakes and Waffles|Sweet breakfast dishes;Drinks|Coffee and juices",
      "American Breakfast|Eggs, bacon and bread;Mexican Breakfast|Eggs, beans and tortillas;Ranch-style Eggs|Eggs with salsa;Pancakes|3 pancakes with honey;Café de Olla|Traditional spiced Mexican coffee"
    ],
    "dessert-shop": [
      "Desserts and Sweets",
      "Cakes, ice cream and sweet treats",
      "Cakes|Whole cakes and slices;Ice Cream|Artisan ice cream;Cookies|Homemade cookies;Drinks|Sweet drinks",
      "Chocolate Cake|Whole chocolate cake;Tres Leches Cake|Traditional three-milk cake;Vanilla Ice Cream|2 scoops of vanilla ice cream;Strawberry Ice Cream|2 scoops of strawberry ice cream;Chocolate Cookies|6 homemade chocolate cookies;Frappé|Creamy blended iced drink"
    ],
    "grocery": [
      "Neighborhood Grocery",
      "Packaged groceries for pickup or local delivery. Example catalog: review prices and stock before publishing.",
      "Pantry|Rice, beans and everyday staples;Drinks|Water and packaged drinks;Household|Household essentials;Snacks|Packaged snacks",
      "Rice 1 kg|One sealed 1 kg bag;Beans 900 g|One sealed 900 g bag;Water 1 L|One 1 L bottle;Milk 1 L|One 1 L carton;Dish Soap 750 ml|One 750 ml bottle;Cookies 200 g|One 200 g package"
    ],
    "mascotas": [
      "Pets and Accessories",
      "Food and accessories for dogs and cats. Example catalog: confirm size, age and stock before publishing.",
      "Food|Dry food for dogs and cats;Accessories|Collars, leashes and beds;Grooming|Shampoos and home care;Toys|Chew and play toys",
      "Dog Food 3 kg|One 3 kg bag. Confirm your pet's age and size before buying.;Cat Food 1.5 kg|One 1.5 kg bag. Confirm your cat's age before buying.;Dog Collar Size M|One adjustable size-M collar. Measure the neck before buying.;Pet Bed|One padded bed. Confirm the dimensions before buying.;Pet Shampoo 500 ml|One 500 ml bottle. Confirm your pet's skin type.;Chew Toy|One durable rubber toy. Confirm the recommended size."
    ],
    "papeleria": [
      "Stationery and Office Supplies",
      "School and office supplies. Example catalog: confirm ruling, sizes and stock before publishing.",
      "Notebooks|Notebooks and journals;Writing|Pens, pencils and correction;Office|Organization and paper reams;School|School supplies",
      "100-page Notebook|One 100-page notebook. Confirm the ruling type before buying.;80-page Sewn Journal|One 80-page journal. Confirm the size before buying.;Box of 12 Pens|One box of 12 pens. Confirm the ink color.;HB Pencils, Dozen|One dozen HB pencils. Confirm whether an eraser is included.;Letter Paper Ream, 500 Sheets|One 500-sheet letter-size ream. Confirm the grammage before buying.;School Scissors|One pair of round-tip scissors. Confirm the size before buying."
    ],
    "vinateria": [
      "Wine and Liquor Store",
      "Wines, beers and spirits. Sale for adults only. Example catalog: confirm vintage, volume and stock before publishing.",
      "Red Wines|Reserve and young reds;White and Sparkling|Whites, sparkling and roses;Beers|Craft and imported beers;Spirits and Aperitifs|Distilled drinks and aperitifs",
      "Reserve Red Wine 750 ml|One 750 ml bottle. Adults only. Confirm the vintage before buying.;White Wine 750 ml|One 750 ml bottle. Adults only. Confirm the grape before buying.;Sparkling Wine 750 ml|One 750 ml bottle. Adults only. Confirm the sweetness before buying.;Craft Beer 355 ml|One 355 ml bottle. Adults only. Confirm the style before buying.;100% Agave Tequila 700 ml|One 700 ml bottle. Adults only. Confirm the category before buying.;Artisanal Mezcal 750 ml|One 750 ml bottle. Adults only. Confirm the agave type before buying."
    ],
    "estetica": [
      "Beauty Salon Services",
      "Beauty and personal-care service menu. Bookings via WhatsApp. Example prices: confirm duration and final cost before the appointment.",
      "Cuts and Styling|Cuts for women and men;Color|Dye, highlights and touch-ups;Nails|Manicure and pedicure;Treatments|Hair and skin treatments",
      "Women's Haircut|Includes wash and blow-dry. About 45 minutes.;Men's Haircut|Includes wash and styling. About 30 minutes.;Full Color Treatment|Final price depends on hair length and product. The cost is confirmed before starting.;Manicure|Includes shaping and polish. About 45 minutes.;Pedicure|Includes care and polish. About 60 minutes.;Hair Treatment|One 60-minute session. The recommended treatment is confirmed at the appointment."
    ]
  },
  "pt": {
    "hardware": [
      "Loja de Ferragens do Bairro",
      "Ferramentas, parafusos, hidráulica e acessórios de pintura. Catálogo de exemplo: confirme medidas, compatibilidade, preços e estoque antes de publicar.",
      "Ferramentas|Ferramentas manuais para manutenção e reparos;Parafusos e Fixação|Parafusos, buchas e acessórios de fixação;Hidráulica|Conexões e materiais para instalações de água;Pintura e Acessórios|Pincéis, rolos e acessórios para pintura",
      "Martelo de Unha 16 oz|Uma peça de 16 oz. Confirme o material do cabo antes de comprar.;Jogo de Chaves de Fenda 6 Peças|Um jogo de 6 peças. Confirme as pontas e medidas incluídas.;Parafuso para Madeira 1 polegada, 100 Peças|Uma caixa de 100 peças de 1 polegada. Confirme a bitola e o tipo de cabeça.;Bucha de Nylon 1/4 polegada, 50 Peças|Um pacote de 50 peças. Confirme o material da parede e o parafuso adequados à instalação.;Joelho PVC 90° de 1/2 polegada|Uma conexão de 90 graus. Confirme diâmetro, tipo de união e pressão de trabalho.;Fita Veda Rosca 1/2 polegada × 10 m|Um rolo de 10 m para roscas. Confirme a compatibilidade com o uso previsto.;Pincel de 2 polegadas|Um pincel de 2 polegadas. Confirme a compatibilidade com a tinta escolhida.;Rolo de Pintura de 9 polegadas|Um rolo de 9 polegadas. Confirme o tipo de superfície e se o cabo está incluído."
    ],
    "fashion-women": [
      "Moda Feminina",
      "Roupas e acessórios para mulheres",
      "Vestidos|Vestidos para várias ocasiões;Blusas e Tops|Blusas e tops para o dia a dia;Calças|Calças e jeans;Acessórios|Bolsas e calçados",
      "Vestido Casual|Vestido confortável para o dia a dia;Vestido de Festa|Vestido elegante para ocasiões especiais;Blusa Básica|Blusa básica de algodão;Top Estampado|Top com estampa moderna;Jeans Clássico|Calça jeans de corte regular;Calça Social|Calça elegante para o trabalho;Bolsa de Mão|Bolsa elegante para o dia a dia;Sapato de Salto|Sapato de salto confortável"
    ],
    "tech-store": [
      "Loja de Tecnologia",
      "Celulares, notebooks e acessórios de tecnologia",
      "Smartphones|Telefones celulares;Notebooks|Computadores portáteis;Acessórios|Carregadores e fones de ouvido;Tablets|Tablets e dispositivos móveis",
      "Smartphone Intermediário|Smartphone com recursos e preço equilibrados;Smartphone Premium|Smartphone com recursos avançados;Notebook Básico|Notebook para trabalho e estudo;Notebook Gamer|Notebook potente para jogos;Fones sem Fio|Fones com cancelamento de ruído;Carregador Rápido|Carregador rápido compatível;Tablet de 10 Polegadas|Tablet para leitura e entretenimento"
    ],
    "beauty-store": [
      "Beleza e Cuidados Pessoais",
      "Produtos de beleza e cuidados pessoais",
      "Maquiagem|Produtos de maquiagem;Cuidados Faciais|Cremes e cuidados com o rosto;Cuidados Capilares|Xampus e condicionadores;Fragrâncias|Perfumes e colônias",
      "Base de Maquiagem|Base de longa duração;Paleta de Sombras|Paleta com 12 cores;Creme Hidratante|Hidratante facial;Sérum de Vitamina C|Sérum facial com vitamina C;Xampu Reparador|Xampu para cabelos danificados;Máscara Capilar|Máscara nutritiva para os cabelos;Perfume Feminino|Fragrância elegante"
    ],
    "home-decor": [
      "Casa e Decoração",
      "Artigos para casa e decoração",
      "Decoração|Acessórios decorativos;Têxteis|Cortinas e toalhas de mesa;Iluminação|Luminárias e luzes;Organização|Organizadores e armazenamento",
      "Quadro Decorativo|Quadro moderno para a parede;Vaso Decorativo|Vaso decorativo elegante;Cortinas Modernas|Conjunto de cortinas para casa;Toalha de Mesa Bordada|Toalha de mesa elegante e bordada;Luminária de Chão|Luminária de chão com LED;Luminária de Mesa|Luminária decorativa de mesa;Organizador de Roupas|Organizador para o guarda-roupa"
    ],
    "sports-store": [
      "Esportes e Fitness",
      "Roupas esportivas e equipamentos de treino",
      "Roupas Esportivas|Roupas para treinar;Calçados Esportivos|Calçados para exercícios;Equipamentos|Pesos e equipamentos de treino;Acessórios|Garrafas e bolsas",
      "Camiseta Esportiva|Camiseta respirável para treinos;Calça de Treino|Calça confortável para exercícios;Tênis de Corrida|Tênis para correr;Tênis de Treino|Tênis para treinos variados;Halteres Ajustáveis|Par de halteres de 10 kg;Tapete de Ioga|Tapete antiderrapante para exercícios;Garrafa Esportiva|Garrafa térmica de 750 ml"
    ],
    "toys-store": [
      "Brinquedos e Jogos",
      "Brinquedos infantis e diversão em família",
      "Brinquedos Educativos|Aprender brincando;Bonecas e Figuras|Bonecas e figuras de ação;Jogos de Tabuleiro|Jogos para toda a família;Ao Ar Livre|Brinquedos para áreas externas",
      "Quebra-cabeça de 100 Peças|Quebra-cabeça educativo;Blocos de Montar|Conjunto criativo de blocos;Boneca Articulada|Boneca com acessórios;Figura de Ação|Figura colecionável;Jogo de Cartas|Jogo de cartas para a família;Jogo de Xadrez|Conjunto completo de xadrez;Bola de Futebol|Bola de futebol tamanho 5"
    ],
    "art-supplies": [
      "Arte e Artesanato",
      "Materiais para projetos de arte e artesanato",
      "Tintas|Tintas e aquarelas;Pincéis e Ferramentas|Ferramentas para criar arte;Papelaria|Lápis e marcadores;Materiais|Tecidos e linhas",
      "Conjunto de Aquarelas|Conjunto com 12 cores;Tinta Acrílica|Tinta acrílica de 250 ml;Conjunto de Pincéis|Conjunto com 10 pincéis;Paleta de Pintura|Paleta de madeira;Lápis de Cor|Conjunto com 24 lápis;Marcadores Profissionais|Conjunto com 12 marcadores;Tecido para Bordar|1 m de tecido de algodão"
    ],
    "health-store": [
      "Saúde e Bem-estar",
      "Produtos de cuidados pessoais e suplementos",
      "Suplementos|Vitaminas e suplementos;Produtos Naturais|Produtos naturais para o dia a dia;Cuidados Pessoais|Itens de cuidados pessoais;Fitness|Produtos para atividades físicas",
      "Multivitamínico|Suplemento multivitamínico;Vitamina D3|Vitamina D3, 1000 UI;Mel Orgânico|500 g de mel puro;Óleo de Coco|Óleo de coco virgem;Sabonete Natural|Sabonete artesanal;Creme Natural|Creme hidratante natural;Proteína em Pó|1 kg de proteína whey"
    ],
    "books-store": [
      "Livros e Educação",
      "Livros e materiais educativos",
      "Ficção|Romances e literatura;Não Ficção|Biografias e ensaios;Educação|Livros educativos;Livros Infantis|Livros para crianças",
      "Romance Bestseller|Romance popular;Clássico Literário|Obra clássica da literatura;Biografia Inspiradora|Biografia de uma vida inspiradora;Livro de Negócios|Guia prático de negócios;Livro de Matemática|Livro educativo de matemática;Conto Infantil|Livro de histórias ilustrado;Livro de Atividades|Livro com atividades interativas"
    ],
    "gifts-store": [
      "Presentes e Lembranças",
      "Presentes para ocasiões especiais",
      "Para Ele|Ideias de presentes masculinos;Para Ela|Ideias de presentes femininos;Para Crianças|Ideias de presentes infantis;Casa|Presentes para a casa",
      "Relógio Elegante|Relógio de pulso elegante;Kit de Barbear|Kit completo para barbear;Colar de Prata|Colar de prata para presentear;Bolsa de Design|Bolsa de mão elegante;Brinquedo Educativo|Brinquedo para aprender brincando;Conjunto de Pintura|Conjunto criativo de pintura;Vela Aromática|Vela decorativa aromática"
    ],
    "mexican-restaurant": [
      "Restaurante Mexicano",
      "Culinária mexicana tradicional",
      "Tacos|Tacos tradicionais e especiais;Pratos Principais|Pratos principais mexicanos;Petiscos|Quesadillas e gorditas;Bebidas|Bebidas frescas e refrigerantes",
      "Tacos al Pastor|3 tacos de carne suína marinada com abacaxi;Tacos de Carne Assada|3 tacos com carne bovina grelhada;Mole Poblano|Frango com molho mole poblano;Pimentões Recheados|2 pimentões recheados com queijo;Quesadillas|3 quesadillas de queijo;Gorditas|2 gorditas com recheio de carne suína;Horchata|Bebida tradicional de arroz e canela"
    ],
    "italian-restaurant": [
      "Restaurante Italiano",
      "Culinária italiana tradicional",
      "Massas|Pratos de massas frescas;Pizzas|Pizzas artesanais;Saladas|Saladas frescas;Sobremesas|Sobremesas italianas",
      "Espaguete Carbonara|Espaguete com bacon e creme;Lasanha|Lasanha caseira;Pizza Margherita|Pizza italiana clássica;Pizza de Pepperoni|Pizza coberta com pepperoni;Salada César|Salada César fresca;Tiramisù|Sobremesa italiana clássica"
    ],
    "cafe": [
      "Cafeteria",
      "Café, bolos e café da manhã",
      "Cafés|Cafés especiais;Bolos|Bolos e sobremesas;Bebidas Geladas|Frappés e bebidas geladas;Café da Manhã|Refeições para começar o dia",
      "Café Americano|Café americano quente;Cappuccino|Cappuccino com espuma de leite;Bolo de Chocolate|Fatia de bolo de chocolate;Cheesecake|Cheesecake cremoso;Frappé de Baunilha|Frappé cremoso de baunilha;Café da Manhã Continental|Café da manhã continental completo"
    ],
    "sushi-restaurant": [
      "Restaurante de Sushi",
      "Sushi fresco e pratos japoneses",
      "Rolls|Enrolados de sushi;Nigiri|Nigiri e sashimi;Bebidas|Bebidas japonesas;Combos|Combinações de pratos",
      "California Roll|6 peças de California roll;Dragon Roll|8 peças de dragon roll;Nigiri de Salmão|2 peças de nigiri de salmão;Sashimi Misto|Seleção de sashimis;Chá Verde|Chá verde quente;Combo para Dois|Combo completo para duas pessoas"
    ],
    "bbq-restaurant": [
      "Restaurante de Churrasco",
      "Carnes grelhadas e acompanhamentos",
      "Carnes|Cortes de carne;Acompanhamentos|Porções para acompanhar;Hambúrgueres|Hambúrgueres artesanais;Bebidas|Refrigerantes e cervejas",
      "Ribeye|Corte de ribeye de 300 g;Costelas BBQ|Costelas grelhadas com molho barbecue;Batatas Fritas|Porção de batatas fritas;Salada de Repolho|Salada fresca de repolho;Hambúrguer Clássico|Hambúrguer servido com batatas;Cerveja Artesanal|Cerveja artesanal local"
    ],
    "vegetarian-restaurant": [
      "Restaurante Vegetariano",
      "Refeições vegetarianas e ingredientes frescos",
      "Saladas|Saladas frescas;Pratos Principais|Pratos principais vegetarianos;Smoothies|Bebidas de frutas e vegetais;Sobremesas|Sobremesas vegetarianas",
      "Salada Mediterrânea|Salada com azeitonas;Salada de Quinoa|Salada com quinoa;Curry de Legumes|Curry preparado com legumes;Buddha Bowl|Tigela de vegetais e grãos;Smoothie Verde|Bebida cremosa com espinafre;Bolo Vegano|Bolo preparado sem laticínios"
    ],
    "seafood-restaurant": [
      "Peixes e Frutos do Mar",
      "Pratos de peixes e frutos do mar frescos",
      "Ceviches|Ceviches frescos;Peixes|Peixes grelhados;Frutos do Mar|Camarões e lagostas;Bebidas|Bebidas refrescantes",
      "Ceviche de Peixe|Ceviche de peixe fresco;Ceviche de Camarão|Ceviche preparado com camarão;Peixe Inteiro Grelhado|Peixe inteiro grelhado com temperos;Camarões ao Alho|Camarões grandes preparados com alho;Bebida de Hibisco|Bebida refrescante de hibisco"
    ],
    "fast-food": [
      "Hambúrgueres e Lanches",
      "Hambúrgueres, batatas e combos",
      "Hambúrgueres|Hambúrgueres preparados na hora;Batatas e Anéis|Porções de acompanhamento;Bebidas|Refrigerantes e milk-shakes;Combos|Combinações de lanches",
      "Hambúrguer Clássico|Hambúrguer servido com batatas;Hambúrguer Duplo|Hambúrguer com duas carnes;Batatas Fritas|Porção grande de batatas;Anéis de Cebola|6 anéis de cebola;Milk-shake de Chocolate|Milk-shake cremoso de chocolate;Combo #1|Hambúrguer, batatas e refrigerante"
    ],
    "breakfast-restaurant": [
      "Café da Manhã e Brunch",
      "Sabores para começar o dia",
      "Café da Manhã|Refeições completas;Ovos|Pratos preparados com ovos;Panquecas e Waffles|Opções doces para o café;Bebidas|Cafés e sucos",
      "Café da Manhã Americano|Ovos, bacon e pão;Café da Manhã Mexicano|Ovos, feijão e tortilhas;Ovos à Mexicana|Ovos com molho;Panquecas|3 panquecas com mel;Café de Olla|Café mexicano tradicional com especiarias"
    ],
    "dessert-shop": [
      "Sobremesas e Doces",
      "Bolos, sorvetes e doces",
      "Bolos|Bolos inteiros e fatias;Sorvetes|Sorvetes artesanais;Biscoitos|Biscoitos caseiros;Bebidas|Bebidas doces",
      "Bolo de Chocolate|Bolo de chocolate inteiro;Bolo Três Leites|Bolo tradicional de três leites;Sorvete de Baunilha|2 bolas de sorvete de baunilha;Sorvete de Morango|2 bolas de sorvete de morango;Biscoitos de Chocolate|6 biscoitos caseiros de chocolate;Frappé|Bebida gelada batida e cremosa"
    ],
    "grocery": [
      "Mercadinho do Bairro",
      "Mercadorias embaladas para retirada ou entrega local. Catálogo de exemplo: revise preços e estoque antes de publicar.",
      "Mercearia|Arroz, feijão e itens básicos;Bebidas|Água e bebidas embaladas;Casa|Itens essenciais para a casa;Lanches|Biscoitos e lanches embalados",
      "Arroz 1 kg|Um pacote lacrado de 1 kg;Feijão 900 g|Um pacote lacrado de 900 g;Água 1 L|Uma garrafa de 1 L;Leite 1 L|Uma caixa de 1 L;Detergente 750 ml|Uma garrafa de 750 ml;Biscoitos 200 g|Um pacote de 200 g"
    ],
    "mascotas": [
      "Pets e Acessórios",
      "Alimentos e acessórios para cães e gatos. Catálogo de exemplo: confirme tamanho, idade e estoque antes de publicar.",
      "Alimentos|Ração seca para cães e gatos;Acessórios|Coleiras, guias e camas;Higiene|Xampus e cuidados em casa;Brinquedos|Brinquedos de morder e diversão",
      "Ração para Cão 3 kg|Um pacote de 3 kg. Confirme a idade e o tamanho do seu pet antes de comprar.;Ração para Gato 1,5 kg|Um pacote de 1,5 kg. Confirme a idade do seu gato antes de comprar.;Coleira para Cão Tamanho M|Uma coleira ajustável tamanho M. Meça o pescoço antes de comprar.;Cama para Pet|Uma cama acolchoada. Confirme as medidas antes de comprar.;Xampu para Pets 500 ml|Um frasco de 500 ml. Confirme o tipo de pele do seu pet.;Brinquedo de Morder|Um brinquedo de borracha resistente. Confirme o tamanho recomendado."
    ],
    "papeleria": [
      "Papelaria e Escritório",
      "Material escolar e de escritório. Catálogo de exemplo: confirme pautado, medidas e estoque antes de publicar.",
      "Cadernos|Cadernos e agendas;Escrita|Canetas, lápis e correção;Escritório|Organização e resmas de papel;Escolar|Material para a escola",
      "Caderno de 100 Folhas|Um caderno de 100 folhas. Confirme o tipo de pautado antes de comprar.;Agenda Costurada 80 Folhas|Uma agenda de 80 folhas. Confirme o tamanho antes de comprar.;Caixa de Canetas 12 Peças|Uma caixa com 12 canetas. Confirme a cor da tinta.;Lápis HB, Dúzia|Uma dúzia de lápis HB. Confirme se incluem borracha.;Resma Carta 500 Folhas|Uma resma de 500 folhas tamanho carta. Confirme a gramatura antes de comprar.;Tesoura Escolar|Uma tesoura de ponta redonda. Confirme o tamanho antes de comprar."
    ],
    "vinateria": [
      "Vinhos e Licores",
      "Vinhos, cervezas e destilados. Venda apenas para maiores de idade. Catálogo de exemplo: confirme safra, volume e estoque antes de publicar.",
      "Vinhos Tintos|Tintos reserva e jovens;Brancos e Espumantes|Brancos, espumantes e rosés;Cervezas|Cervezas artesanais e importadas;Destilados e Aperitivos|Destilados e aperitivos",
      "Vinho Tinto Reserva 750 ml|Uma garrafa de 750 ml. Venda apenas para maiores. Confirme a safra antes de comprar.;Vinho Branco 750 ml|Uma garrafa de 750 ml. Venda apenas para maiores. Confirme a uva antes de comprar.;Vinho Espumante 750 ml|Uma garrafa de 750 ml. Venda apenas para maiores. Confirme o dulçor antes de comprar.;Cerveza Artesanal 355 ml|Uma garrafa de 355 ml. Venda apenas para maiores. Confirme o estilo antes de comprar.;Tequila 100% Agave 700 ml|Uma garrafa de 700 ml. Venda apenas para maiores. Confirme a categoria antes de comprar.;Mezcal Artesanal 750 ml|Uma garrafa de 750 ml. Venda apenas para maiores. Confirme o tipo de agave antes de comprar."
    ],
    "estetica": [
      "Serviços de Estética",
      "Cardápio de serviços de estética e cuidados pessoais. Agendamento pelo WhatsApp. Preços de exemplo: confirme a duração e o valor final antes da visita.",
      "Cortes e Estilo|Cortes para mulheres e homens;Coloração|Tintura, mechas e retoques;Unhas|Manicure e pedicure;Tratamentos|Tratamentos capilares e de pele",
      "Corte Feminino|Inclui lavagem e secagem. Duração aproximada de 45 minutos.;Corte Masculino|Inclui lavagem e finalização. Duração aproximada de 30 minutos.;Coloração Completa|O valor final depende do comprimento e do produto. O preço é confirmado antes de começar.;Manicure|Inclui lixamento e esmaltação. Duração aproximada de 45 minutos.;Pedicure|Inclui cuidados e esmaltação. Duração aproximada de 60 minutos.;Tratamento Capilar|Sessão de 60 minutos. O tratamento recomendado é confirmado na visita."
    ]
  }
};

// First-screen merchandising for every starter, per locale. Limits follow the
// shared registry constants (hero 90 / sub 180 / announcement 120 / badges
// 4×36 / featured 6×80). featuredProductNames MUST copy that locale's product
// names exactly — the storefront highlights exact matches only. Announcements
// never invent offers; badges never claim delivery/payment/origin/certs.
const TEMPLATE_MERCHANDISING = {
  es: {
    "fashion-women": { heroHeadline: "Estilo que te acompaña todos los días", heroSubheadline: "Prendas y accesorios seleccionados para vestir bien en cualquier ocasión, del día a la oficina.", announcement: "Nuevo catálogo de temporada: descubre las piezas recién llegadas.", trustBadges: ["Selección curada", "Calidad en materiales", "Asesoría de talla"], featuredProductNames: ["Vestido Elegante", "Bolsa de Mano", "Zapatos de Tacón"] },
    "tech-store": { heroHeadline: "Tecnología que sí te sirve", heroSubheadline: "Smartphones, laptops y accesorios con especificaciones claras para que elijas bien.", announcement: "Catálogo actualizado con lo último en gadgets y accesorios.", trustBadges: ["Especificaciones claras", "Equipos verificados", "Asesoría técnica"], featuredProductNames: ["Laptop Gaming", "Smartphone Gama Alta", "Auriculares Inalámbricos"] },
    "beauty-store": { heroHeadline: "Belleza con rutinas que funcionan", heroSubheadline: "Maquillaje y cuidado facial y capilar para tu rutina diaria, paso a paso.", announcement: "Explora los favoritos de cuidado facial de la temporada.", trustBadges: ["Marcas confiables", "Rutinas a tu medida", "Productos frescos"], featuredProductNames: ["Sérum Vitamina C", "Paleta de Sombras", "Perfume Femenino"] },
    "home-decor": { heroHeadline: "Tu casa con tu estilo", heroSubheadline: "Decoración, textiles e iluminación para renovar cada rincón sin gastar de más.", announcement: "Ideas nuevas para renovar tu sala y recámara este mes.", trustBadges: ["Piezas atemporales", "Materiales duraderos", "Estilo versátil"], featuredProductNames: ["Lámpara de Pie", "Cuadro Decorativo", "Cortinas Modernas"] },
    "sports-store": { heroHeadline: "Entrénate con el equipo correcto", heroSubheadline: "Ropa, calzado y accesorios para correr, entrenar y recuperar mejor.", announcement: "Todo lo necesario para tu siguiente rutina está aquí.", trustBadges: ["Equipo por disciplina", "Tallas y medidas claras", "Accesorios prácticos"], featuredProductNames: ["Tenis Running", "Mancuernas Ajustables", "Colchoneta Yoga"] },
    "toys-store": { heroHeadline: "Jugar es aprender", heroSubheadline: "Juguetes educativos y juegos familiares para cada edad e interés.", announcement: "Regalos que divierten y enseñan, para todas las edades.", trustBadges: ["Juguetes por edad", "Juegos familiares", "Regalos originales"], featuredProductNames: ["Bloques de Construcción", "Ajedrez", "Rompecabezas 100 piezas"] },
    "art-supplies": { heroHeadline: "Materiales para crear sin límites", heroSubheadline: "Pinturas, pinceles y papelería para artistas que empiezan y para los que ya llevan años creando.", announcement: "Stock renovado de pinturas y papelería para tu siguiente proyecto.", trustBadges: ["Materiales de artista", "Surtido para técnicas mixtas", "Para todos los niveles"], featuredProductNames: ["Set de Acuarelas", "Set de Pinceles", "Lápices de Colores"] },
    "health-store": { heroHeadline: "Bienestar que se nota", heroSubheadline: "Suplementos y productos naturales para acompañar tu día a día con hábitos más sanos.", announcement: "Descubre los complementos favoritos de nuestra comunidad.", trustBadges: ["Ingredientes transparentes", "Uso recomendado claro", "Productos naturales"], featuredProductNames: ["Proteína en Polvo", "Multivitamínico", "Miel Orgánica"] },
    "books-store": { heroHeadline: "Tu próxima lectura está aquí", heroSubheadline: "Novelas, biografías y material educativo para lectores de todas las edades.", announcement: "Novedades y clásicos recién llegados a nuestro catálogo.", trustBadges: ["Selección variada", "Títulos para todas las edades", "Material educativo"], featuredProductNames: ["Novela Bestseller", "Biografía Inspiradora", "Cuento Infantil"] },
    "gifts-store": { heroHeadline: "Regalos que se recuerdan", heroSubheadline: "Detalles para cada ocasión: cumpleaños, aniversarios o simplemente porque sí.", announcement: "Encuentra el detalle perfecto para tu próxima ocasión especial.", trustBadges: ["Regalos por ocasión", "Detalles originales", "Para toda la familia"], featuredProductNames: ["Reloj Elegante", "Joyería Fina", "Vela Aromática"] },
    "grocery": { heroHeadline: "Lo de la lista, cerca de ti", heroSubheadline: "Despensa, bebidas y artículos del hogar empacados para recoger o recibir a domicilio.", announcement: "Catálogo de ejemplo: revisa precios y existencias antes de publicar.", trustBadges: ["Productos empacados", "Recoger o domicilio", "Pedidos por WhatsApp"], featuredProductNames: ["Arroz 1 kg", "Agua 1 L", "Galletas 200 g"] },
    "hardware": { heroHeadline: "Ferretería que resuelve", heroSubheadline: "Herramientas, tornillería, plomería y pintura para mantenimiento y proyectos del hogar.", announcement: "Catálogo de ejemplo: confirma medidas, compatibilidad y existencias antes de publicar.", trustBadges: ["Asesoría en tienda", "Piezas surtidas", "Para casa y taller"], featuredProductNames: ["Martillo de Uña 16 oz", "Juego de Desarmadores 6 Piezas", "Rodillo de 9 pulgadas"] },
    "mascotas": { heroHeadline: "Todo para tu mejor amigo", heroSubheadline: "Alimentos, accesorios y cuidado para perros y gatos, con tallas y edades claras.", announcement: "Catálogo de ejemplo: confirma talla, edad y existencias antes de publicar.", trustBadges: ["Tallas y edades claras", "Marcas conocidas", "Para perros y gatos"], featuredProductNames: ["Alimento para Perro 3 kg", "Cama para Mascota", "Juguete para Masticar"] },
    "papeleria": { heroHeadline: "Útiles para estudiar y trabajar", heroSubheadline: "Cuadernos, escritura y oficina con medidas y rayados bien explicados.", announcement: "Catálogo de ejemplo: confirma rayado, medidas y existencias antes de publicar.", trustBadges: ["Medidas explicadas", "Precios por pieza", "Para escuela y oficina"], featuredProductNames: ["Cuaderno Profesional 100 hojas", "Bolígrafos 12 piezas", "Resma Papel Carta 500 hojas"] },
    "vinateria": { heroHeadline: "La copa correcta para cada ocasión", heroSubheadline: "Vinos, cervezas y licores seleccionados. Venta solo para mayores de edad.", announcement: "Catálogo de ejemplo: confirma añada, contenido y existencias antes de publicar.", trustBadges: ["Venta solo a mayores de edad", "Selección curada", "Botellas selladas"], featuredProductNames: ["Vino Tinto Reserva 750 ml", "Tequila 100% Agave 700 ml", "Vino Espumoso 750 ml"] },
    "estetica": { heroHeadline: "Reserva tu momento de cuidado", heroSubheadline: "Cortes, color, uñas y tratamientos con duración y costo claros antes de tu cita.", announcement: "Agenda por WhatsApp. Precios de ejemplo: confirma el costo final antes de la cita.", trustBadges: ["Agenda por WhatsApp", "Duración por servicio", "Costo confirmado antes"], featuredProductNames: ["Corte de Dama", "Tinte Completo", "Pedicure"] },
    "mexican-restaurant": { heroHeadline: "Antojo resuelto, cocina mexicana", heroSubheadline: "Tacos, platillos típicos y aguas frescas preparados al momento con recetas de siempre.", announcement: "La cocina abre con lo mejor de la gastronomía mexicana.", trustBadges: ["Recetas de la casa", "Porciones generosas", "Pedidos por WhatsApp"], featuredProductNames: ["Tacos al Pastor", "Mole Poblano", "Agua de Horchata"] },
    "italian-restaurant": { heroHeadline: "Italia en cada plato", heroSubheadline: "Pastas, pizzas artesanales y postres clásicos preparados como en casa.", announcement: "Nuestra carta italiana de siempre, lista para antojarte.", trustBadges: ["Pasta fresca", "Pizzas artesanales", "Postres caseros"], featuredProductNames: ["Spaghetti Carbonara", "Pizza Margherita", "Tiramisú"] },
    "cafe": { heroHeadline: "Tu café de cada día", heroSubheadline: "Café de especialidad, pan recién horneado y desayunos para empezar bien.", announcement: "Pan y postres recién horneados cada mañana.", trustBadges: ["Café de especialidad", "Pan recién horneado", "Desayunos completos"], featuredProductNames: ["Cappuccino", "Cheesecake", "Desayuno Continental"] },
    "sushi-restaurant": { heroHeadline: "Fresco, del mar a tu mesa", heroSubheadline: "Rolls, nigiri y sashimi preparados al momento con cortes precisos.", announcement: "Nueva carta de rolls y combinaciones para compartir.", trustBadges: ["Pescado fresco", "Cortes precisos", "Combos para compartir"], featuredProductNames: ["Dragon Roll", "California Roll", "Combo para 2"] },
    "bbq-restaurant": { heroHeadline: "Carne a la parrilla, como debe ser", heroSubheadline: "Cortes, costillas y guarniciones a las brasas con sazón de parrilla.", announcement: "Las brasas están listas: cortes y costillas recién salidos.", trustBadges: ["Cortes a la brasa", "Guarniciones caseras", "Ambiente familiar"], featuredProductNames: ["Ribeye", "Costillas BBQ", "Hamburguesa Clásica"] },
    "vegetarian-restaurant": { heroHeadline: "Verde, fresco y contundente", heroSubheadline: "Ensaladas, bowls y platillos vegetarianos con ingredientes frescos y combinaciones completas.", announcement: "Carta renovada de bowls y ensaladas de temporada.", trustBadges: ["Ingredientes frescos", "Opciones vegetarianas", "Combos nutritivos"], featuredProductNames: ["Bowl de Buddha", "Curry Vegetariano", "Smoothie Verde"] },
    "seafood-restaurant": { heroHeadline: "El mar, bien servido", heroSubheadline: "Ceviches, pescados y mariscos preparados al momento con sazón costera.", announcement: "Llegó el pescado fresco de la semana: prueba nuestros ceviches.", trustBadges: ["Pescado fresco", "Sazón costera", "Porciones para compartir"], featuredProductNames: ["Ceviche de Pescado", "Pescado a la Talla", "Camarones al Ajillo"] },
    "fast-food": { heroHeadline: "Antojo rápido, sabor completo", heroSubheadline: "Hamburguesas, papas y malteadas preparadas al momento para llevar o disfrutar aquí.", announcement: "Combos listos para el antojo de hoy.", trustBadges: ["Preparado al momento", "Combos para todos", "Para llevar"], featuredProductNames: ["Hamburguesa Doble", "Combo #1", "Malteada de Chocolate"] },
    "breakfast-restaurant": { heroHeadline: "Empieza rico el día", heroSubheadline: "Desayunos completos, huevos al gusto y hotcakes con café recién servido.", announcement: "El café ya está listo: desayunos completos toda la mañana.", trustBadges: ["Desayunos completos", "Café recién servido", "Recetas caseras"], featuredProductNames: ["Desayuno Mexicano", "Huevos Rancheros", "Hotcakes"] },
    "dessert-shop": { heroHeadline: "Un momento dulce", heroSubheadline: "Pasteles, helados artesanales y galletas caseras para celebrar o antojarse.", announcement: "Repostería recién hecha todos los días.", trustBadges: ["Repostería casera", "Helados artesanales", "Para celebrar"], featuredProductNames: ["Pastel de Chocolate", "Tres Leches", "Galletas de Chocolate"] }
  },
  en: {
    "fashion-women": { heroHeadline: "Style that carries your day", heroSubheadline: "Clothing and accessories picked to dress well anywhere, from errands to the office.", announcement: "New season catalog: discover the latest arrivals.", trustBadges: ["Curated selection", "Quality materials", "Size advice"], featuredProductNames: ["Evening Dress", "Handbag", "High Heels"] },
    "tech-store": { heroHeadline: "Tech that actually fits you", heroSubheadline: "Smartphones, laptops and accessories with clear specs so you can choose well.", announcement: "Catalog updated with the latest gadgets and accessories.", trustBadges: ["Clear specifications", "Verified equipment", "Tech advice"], featuredProductNames: ["Gaming Laptop", "Premium Smartphone", "Wireless Headphones"] },
    "beauty-store": { heroHeadline: "Beauty routines that work", heroSubheadline: "Makeup and skin and hair care for your daily routine, step by step.", announcement: "Explore this season's facial-care favorites.", trustBadges: ["Trusted brands", "Tailored routines", "Fresh products"], featuredProductNames: ["Vitamin C Serum", "Eyeshadow Palette", "Women’s Perfume"] },
    "home-decor": { heroHeadline: "Your home, your style", heroSubheadline: "Decor, textiles and lighting to refresh every corner without overspending.", announcement: "Fresh ideas to renew your living room and bedroom this month.", trustBadges: ["Timeless pieces", "Durable materials", "Versatile style"], featuredProductNames: ["Floor Lamp", "Wall Art", "Modern Curtains"] },
    "sports-store": { heroHeadline: "Train with the right gear", heroSubheadline: "Clothing, shoes and accessories to run, train and recover better.", announcement: "Everything you need for your next workout is here.", trustBadges: ["Gear per discipline", "Clear sizing", "Practical accessories"], featuredProductNames: ["Running Shoes", "Adjustable Dumbbells", "Yoga Mat"] },
    "toys-store": { heroHeadline: "Playing is learning", heroSubheadline: "Educational toys and family games for every age and interest.", announcement: "Gifts that entertain and teach, for all ages.", trustBadges: ["Toys by age", "Family games", "Original gifts"], featuredProductNames: ["Building Blocks", "Chess Set", "100-piece Puzzle"] },
    "art-supplies": { heroHeadline: "Materials to create without limits", heroSubheadline: "Paints, brushes and stationery for starting artists and longtime creators alike.", announcement: "Restocked paints and stationery for your next project.", trustBadges: ["Artist-grade materials", "Mixed-media variety", "All skill levels"], featuredProductNames: ["Watercolor Set", "Brush Set", "Colored Pencils"] },
    "health-store": { heroHeadline: "Wellness you can feel", heroSubheadline: "Supplements and natural products to support healthier everyday habits.", announcement: "Discover our community's favorite supplements.", trustBadges: ["Transparent ingredients", "Clear usage guidance", "Natural products"], featuredProductNames: ["Protein Powder", "Multivitamin", "Organic Honey"] },
    "books-store": { heroHeadline: "Your next read is here", heroSubheadline: "Novels, biographies and educational material for readers of all ages.", announcement: "New arrivals and classics just added to the catalog.", trustBadges: ["Wide selection", "Titles for all ages", "Educational material"], featuredProductNames: ["Bestselling Novel", "Inspiring Biography", "Children’s Story"] },
    "gifts-store": { heroHeadline: "Gifts they remember", heroSubheadline: "Thoughtful details for every occasion: birthdays, anniversaries or just because.", announcement: "Find the perfect gift for your next special occasion.", trustBadges: ["Gifts by occasion", "Original details", "For the whole family"], featuredProductNames: ["Elegant Watch", "Silver Necklace", "Scented Candle"] },
    "grocery": { heroHeadline: "Your list, close to home", heroSubheadline: "Pantry staples, drinks and household goods packaged for pickup or local delivery.", announcement: "Example catalog: review prices and stock before publishing.", trustBadges: ["Packaged goods", "Pickup or delivery", "Orders via WhatsApp"], featuredProductNames: ["Rice 1 kg", "Water 1 L", "Cookies 200 g"] },
    "hardware": { heroHeadline: "The hardware store that solves", heroSubheadline: "Tools, fasteners, plumbing and paint for repairs and home projects.", announcement: "Example catalog: confirm sizes, compatibility and stock before publishing.", trustBadges: ["In-store advice", "Assorted parts", "Home and workshop"], featuredProductNames: ["16 oz Claw Hammer", "6-piece Screwdriver Set", "9-inch Paint Roller"] },
    "mascotas": { heroHeadline: "Everything for your best friend", heroSubheadline: "Food, accessories and care for dogs and cats, with clear sizes and ages.", announcement: "Example catalog: confirm size, age and stock before publishing.", trustBadges: ["Clear sizes and ages", "Known brands", "For dogs and cats"], featuredProductNames: ["Dog Food 3 kg", "Pet Bed", "Chew Toy"] },
    "papeleria": { heroHeadline: "Supplies for study and work", heroSubheadline: "Notebooks, writing and office supplies with sizes and ruling clearly explained.", announcement: "Example catalog: confirm ruling, sizes and stock before publishing.", trustBadges: ["Sizes explained", "Per-piece pricing", "School and office"], featuredProductNames: ["100-page Notebook", "Box of 12 Pens", "Letter Paper Ream, 500 Sheets"] },
    "vinateria": { heroHeadline: "The right glass for every occasion", heroSubheadline: "Selected wines, beers and spirits. Adults-only sale.", announcement: "Example catalog: confirm vintage, volume and stock before publishing.", trustBadges: ["Adults only", "Curated selection", "Sealed bottles"], featuredProductNames: ["Reserve Red Wine 750 ml", "100% Agave Tequila 700 ml", "Sparkling Wine 750 ml"] },
    "estetica": { heroHeadline: "Book your moment of care", heroSubheadline: "Cuts, color, nails and treatments with clear duration and cost before your appointment.", announcement: "Bookings via WhatsApp. Example prices: confirm the final cost before your visit.", trustBadges: ["Book via WhatsApp", "Duration per service", "Cost confirmed first"], featuredProductNames: ["Women's Haircut", "Full Color Treatment", "Pedicure"] },
    "mexican-restaurant": { heroHeadline: "Craving solved, Mexican style", heroSubheadline: "Tacos, classic dishes and fresh drinks made to order with time-tested recipes.", announcement: "The kitchen is open with the best of Mexican cooking.", trustBadges: ["House recipes", "Generous portions", "Orders via WhatsApp"], featuredProductNames: ["Al Pastor Tacos", "Mole Poblano", "Horchata"] },
    "italian-restaurant": { heroHeadline: "Italy on every plate", heroSubheadline: "Pastas, artisan pizzas and classic desserts prepared like at home.", announcement: "Our Italian menu, ready to make you hungry.", trustBadges: ["Fresh pasta", "Artisan pizzas", "Homemade desserts"], featuredProductNames: ["Spaghetti Carbonara", "Margherita Pizza", "Tiramisu"] },
    "cafe": { heroHeadline: "Your everyday coffee", heroSubheadline: "Specialty coffee, fresh-baked bread and breakfasts to start right.", announcement: "Bread and desserts fresh out of the oven every morning.", trustBadges: ["Specialty coffee", "Fresh-baked goods", "Full breakfasts"], featuredProductNames: ["Cappuccino", "Cheesecake", "Continental Breakfast"] },
    "sushi-restaurant": { heroHeadline: "Fresh, from the sea to your table", heroSubheadline: "Rolls, nigiri and sashimi prepared to order with precise cuts.", announcement: "New menu of rolls and combinations to share.", trustBadges: ["Fresh fish", "Precise cuts", "Combos to share"], featuredProductNames: ["Dragon Roll", "California Roll", "Combo for Two"] },
    "bbq-restaurant": { heroHeadline: "Grilled meat, done right", heroSubheadline: "Steaks, ribs and sides off the coals with real grill flavor.", announcement: "The coals are ready: steaks and ribs fresh off the grill.", trustBadges: ["Charcoal-cut meats", "Homemade sides", "Family atmosphere"], featuredProductNames: ["Ribeye", "BBQ Ribs", "Classic Burger"] },
    "vegetarian-restaurant": { heroHeadline: "Fresh, green and filling", heroSubheadline: "Salads, bowls and vegetarian dishes with fresh ingredients and complete combinations.", announcement: "Renewed menu of seasonal bowls and salads.", trustBadges: ["Fresh ingredients", "Vegetarian options", "Nutritious combos"], featuredProductNames: ["Buddha Bowl", "Vegetable Curry", "Green Smoothie"] },
    "seafood-restaurant": { heroHeadline: "The sea, well served", heroSubheadline: "Ceviches, fish and seafood prepared to order with coastal seasoning.", announcement: "This week's fresh fish has arrived: try our ceviches.", trustBadges: ["Fresh fish", "Coastal seasoning", "Portions to share"], featuredProductNames: ["Fish Ceviche", "Grilled Whole Fish", "Garlic Shrimp"] },
    "fast-food": { heroHeadline: "Fast craving, full flavor", heroSubheadline: "Burgers, fries and milkshakes made to order, to go or to stay.", announcement: "Combos ready for today's craving.", trustBadges: ["Made to order", "Combos for everyone", "To go"], featuredProductNames: ["Double Burger", "Combo #1", "Chocolate Milkshake"] },
    "breakfast-restaurant": { heroHeadline: "Start the day deliciously", heroSubheadline: "Full breakfasts, eggs any style and pancakes with freshly brewed coffee.", announcement: "Coffee is ready: full breakfasts all morning.", trustBadges: ["Complete breakfasts", "Freshly brewed coffee", "Home recipes"], featuredProductNames: ["Mexican Breakfast", "Ranch-style Eggs", "Pancakes"] },
    "dessert-shop": { heroHeadline: "A sweet moment", heroSubheadline: "Cakes, artisan ice cream and homemade cookies to celebrate or indulge.", announcement: "Fresh-baked desserts every day.", trustBadges: ["Homemade baking", "Artisan ice cream", "For celebrating"], featuredProductNames: ["Chocolate Cake", "Tres Leches Cake", "Chocolate Cookies"] }
  },
  pt: {
    "fashion-women": { heroHeadline: "Estilo que acompanha seu dia", heroSubheadline: "Roupas e acessórios escolhidos para vestir bem em qualquer ocasião, do dia a dia ao escritório.", announcement: "Novo catálogo da temporada: conheça as peças que chegaram.", trustBadges: ["Seleção curada", "Qualidade dos materiais", "Consultoria de tamanho"], featuredProductNames: ["Vestido de Festa", "Bolsa de Mão", "Sapato de Salto"] },
    "tech-store": { heroHeadline: "Tecnologia que serve para você", heroSubheadline: "Smartphones, notebooks e acessórios com especificações claras para escolher bem.", announcement: "Catálogo atualizado com os últimos gadgets e acessórios.", trustBadges: ["Especificações claras", "Equipamentos verificados", "Consultoria técnica"], featuredProductNames: ["Notebook Gamer", "Smartphone Premium", "Fones sem Fio"] },
    "beauty-store": { heroHeadline: "Beleza com rotinas que funcionam", heroSubheadline: "Maquiagem e cuidados faciais e capilares para a sua rotina diária, passo a passo.", announcement: "Explore os favoritos de cuidado facial da temporada.", trustBadges: ["Marcas confiáveis", "Rotinas sob medida", "Produtos frescos"], featuredProductNames: ["Sérum de Vitamina C", "Paleta de Sombras", "Perfume Feminino"] },
    "home-decor": { heroHeadline: "Sua casa com o seu estilo", heroSubheadline: "Decoração, têxteis e iluminação para renovar cada canto sem gastar demais.", announcement: "Ideias novas para renovar sala e quarto este mês.", trustBadges: ["Peças atemporais", "Materiais duráveis", "Estilo versátil"], featuredProductNames: ["Luminária de Chão", "Quadro Decorativo", "Cortinas Modernas"] },
    "sports-store": { heroHeadline: "Treine com o equipamento certo", heroSubheadline: "Roupas, calçados e acessórios para correr, treinar e recuperar melhor.", announcement: "Tudo o que você precisa para o próximo treino está aqui.", trustBadges: ["Equipamento por modalidade", "Medidas claras", "Acessórios práticos"], featuredProductNames: ["Tênis de Corrida", "Halteres Ajustáveis", "Tapete de Ioga"] },
    "toys-store": { heroHeadline: "Brincar é aprender", heroSubheadline: "Brinquedos educativos e jogos em família para cada idade e interesse.", announcement: "Presentes que divertem e ensinam, para todas as idades.", trustBadges: ["Brinquedos por idade", "Jogos em família", "Presentes originais"], featuredProductNames: ["Blocos de Montar", "Jogo de Xadrez", "Quebra-cabeça de 100 Peças"] },
    "art-supplies": { heroHeadline: "Materiais para criar sem limites", heroSubheadline: "Tintas, pincéis e papelaria para quem está começando e para quem cria há anos.", announcement: "Estoque renovado de tintas e papelaria para o próximo projeto.", trustBadges: ["Materiais de artista", "Variedade de técnicas", "Todos os níveis"], featuredProductNames: ["Conjunto de Aquarelas", "Conjunto de Pincéis", "Lápis de Cor"] },
    "health-store": { heroHeadline: "Bem-estar que se sente", heroSubheadline: "Suplementos e produtos naturais para acompanhar o dia a dia com hábitos mais saudáveis.", announcement: "Descubra os suplementos favoritos da nossa comunidade.", trustBadges: ["Ingredientes transparentes", "Uso recomendado claro", "Produtos naturais"], featuredProductNames: ["Proteína em Pó", "Multivitamínico", "Mel Orgânico"] },
    "books-store": { heroHeadline: "Sua próxima leitura está aqui", heroSubheadline: "Romances, biografias e material educativo para leitores de todas as idades.", announcement: "Novidades e clássicos que chegaram ao catálogo.", trustBadges: ["Seleção variada", "Títulos para todas as idades", "Material educativo"], featuredProductNames: ["Romance Bestseller", "Biografia Inspiradora", "Conto Infantil"] },
    "gifts-store": { heroHeadline: "Presentes que ficam na memória", heroSubheadline: "Detalhes para cada ocasião: aniversários, datas especiais ou simplesmente porque sim.", announcement: "Encontre o presente perfeito para a próxima ocasião.", trustBadges: ["Presentes por ocasião", "Detalhes originais", "Para toda a família"], featuredProductNames: ["Relógio Elegante", "Colar de Prata", "Vela Aromática"] },
    "grocery": { heroHeadline: "A sua lista, perto de você", heroSubheadline: "Mercearia, bebidas e itens da casa embalados para retirada ou entrega local.", announcement: "Catálogo de exemplo: revise preços e estoque antes de publicar.", trustBadges: ["Produtos embalados", "Retirada ou entrega", "Pedidos por WhatsApp"], featuredProductNames: ["Arroz 1 kg", "Água 1 L", "Biscoitos 200 g"] },
    "hardware": { heroHeadline: "A ferragem que resolve", heroSubheadline: "Ferramentas, parafusos, hidráulica e pintura para manutenção e projetos da casa.", announcement: "Catálogo de exemplo: confirme medidas, compatibilidade e estoque antes de publicar.", trustBadges: ["Consultoria na loja", "Peças variadas", "Casa e oficina"], featuredProductNames: ["Martelo de Unha 16 oz", "Jogo de Chaves de Fenda 6 Peças", "Rolo de Pintura de 9 polegadas"] },
    "mascotas": { heroHeadline: "Tudo para o seu melhor amigo", heroSubheadline: "Alimentos, acessórios e cuidados para cães e gatos, com tamanhos e idades claros.", announcement: "Catálogo de exemplo: confirme tamanho, idade e estoque antes de publicar.", trustBadges: ["Tamanhos e idades claros", "Marcas conhecidas", "Para cães e gatos"], featuredProductNames: ["Ração para Cão 3 kg", "Cama para Pet", "Brinquedo de Morder"] },
    "papeleria": { heroHeadline: "Material para estudiar e trabalhar", heroSubheadline: "Cadernos, escrita e escritório com medidas e pautados bem explicados.", announcement: "Catálogo de exemplo: confirme pautado, medidas e estoque antes de publicar.", trustBadges: ["Medidas explicadas", "Preço por unidade", "Escola e escritório"], featuredProductNames: ["Caderno de 100 Folhas", "Caixa de Canetas 12 Peças", "Resma Carta 500 Folhas"] },
    "vinateria": { heroHeadline: "A taça certa para cada ocasião", heroSubheadline: "Vinhos, cervezas e destilados selecionados. Venda apenas para maiores de idade.", announcement: "Catálogo de exemplo: confirme safra, volume e estoque antes de publicar.", trustBadges: ["Venda apenas para maiores", "Seleção curada", "Garrafas lacradas"], featuredProductNames: ["Vinho Tinto Reserva 750 ml", "Tequila 100% Agave 700 ml", "Vinho Espumante 750 ml"] },
    "estetica": { heroHeadline: "Reserve seu momento de cuidado", heroSubheadline: "Cortes, coloração, unhas e tratamentos com duração e valor claros antes da visita.", announcement: "Agendamento pelo WhatsApp. Preços de exemplo: confirme o valor final antes da visita.", trustBadges: ["Agenda pelo WhatsApp", "Duração por serviço", "Valor confirmado antes"], featuredProductNames: ["Corte Feminino", "Coloração Completa", "Pedicure"] },
    "mexican-restaurant": { heroHeadline: "Antojo resolvido, cozinha mexicana", heroSubheadline: "Tacos, pratos típicos e bebidas frescas feitas na hora com receitas de sempre.", announcement: "A cozinha abre com o melhor da gastronomia mexicana.", trustBadges: ["Receitas da casa", "Porções generosas", "Pedidos por WhatsApp"], featuredProductNames: ["Tacos al Pastor", "Mole Poblano", "Horchata"] },
    "italian-restaurant": { heroHeadline: "Itália em cada prato", heroSubheadline: "Massas, pizzas artesanais e sobremesas clássicas preparadas como em casa.", announcement: "Nosso cardápio italiano de sempre, pronto para dar água na boca.", trustBadges: ["Massa fresca", "Pizzas artesanais", "Sobremesas caseiras"], featuredProductNames: ["Espaguete Carbonara", "Pizza Margherita", "Tiramisù"] },
    "cafe": { heroHeadline: "Seu café de todo dia", heroSubheadline: "Café especial, pão fresquinho e cafés da manhã para começar bem.", announcement: "Pães e sobremesas saindo do forno toda manhã.", trustBadges: ["Café especial", "Padaria fresca", "Cafés completos"], featuredProductNames: ["Cappuccino", "Cheesecake", "Café da Manhã Continental"] },
    "sushi-restaurant": { heroHeadline: "Fresco, do mar para a sua mesa", heroSubheadline: "Rolls, niguiris e sashimis feitos na hora com cortes precisos.", announcement: "Novo cardápio de rolls e combinações para compartilhar.", trustBadges: ["Peixe fresco", "Cortes precisos", "Combos para compartilhar"], featuredProductNames: ["Dragon Roll", "California Roll", "Combo para Dois"] },
    "bbq-restaurant": { heroHeadline: "Carne na brasa, como deve ser", heroSubheadline: "Cortes, costelas e acompanhamentos direto das brasas com sabor de churrasco.", announcement: "As brasas estão prontas: cortes e costelas saindo agora.", trustBadges: ["Cortes na brasa", "Acompanhamentos caseiros", "Ambiente familiar"], featuredProductNames: ["Ribeye", "Costelas BBQ", "Hambúrguer Clássico"] },
    "vegetarian-restaurant": { heroHeadline: "Verde, fresco e consistente", heroSubheadline: "Saladas, bowls e pratos vegetarianos com ingredientes frescos e combinações completas.", announcement: "Cardápio renovado de bowls e saladas da temporada.", trustBadges: ["Ingredientes frescos", "Opções vegetarianas", "Combos nutritivos"], featuredProductNames: ["Buddha Bowl", "Curry de Legumes", "Smoothie Verde"] },
    "seafood-restaurant": { heroHeadline: "O mar, bem servido", heroSubheadline: "Ceviches, peixes e frutos do mar feitos na hora com tempero costeiro.", announcement: "Chegou o peixe fresco da semana: prove nossos ceviches.", trustBadges: ["Peixe fresco", "Tempero costeiro", "Porções para compartilhar"], featuredProductNames: ["Ceviche de Peixe", "Peixe Inteiro Grelhado", "Camarões ao Alho"] },
    "fast-food": { heroHeadline: "Antojo rápido, sabor completo", heroSubheadline: "Hambúrgueres, batatas e milk-shakes feitos na hora, para levar ou ficar.", announcement: "Combos prontos para o antojo de hoje.", trustBadges: ["Feito na hora", "Combos para todos", "Para levar"], featuredProductNames: ["Hambúrguer Duplo", "Combo #1", "Milk-shake de Chocolate"] },
    "breakfast-restaurant": { heroHeadline: "Comece bem o dia", heroSubheadline: "Cafés da manhã completos, ovos como você gosta e panquecas com café passado.", announcement: "O café está pronto: cafés da manhã completos toda manhã.", trustBadges: ["Cafés completos", "Café passado na hora", "Receitas caseiras"], featuredProductNames: ["Café da Manhã Mexicano", "Ovos à Mexicana", "Panquecas"] },
    "dessert-shop": { heroHeadline: "Um momento doce", heroSubheadline: "Bolos, sorvetes artesanais e biscoitos caseiros para celebrar ou se deliciar.", announcement: "Sobremesas fresquinhas todos os dias.", trustBadges: ["Confeitaria caseira", "Sorvetes artesanais", "Para celebrar"], featuredProductNames: ["Bolo de Chocolate", "Bolo Três Leites", "Biscoitos de Chocolate"] }
  }
};

function localizeTemplateMerchandising(templateId, locale) {
  const table = TEMPLATE_MERCHANDISING[locale] || TEMPLATE_MERCHANDISING.es;
  const merchandising = table[templateId];
  if (!merchandising) return undefined;
  return {
    heroHeadline: merchandising.heroHeadline,
    heroSubheadline: merchandising.heroSubheadline,
    announcement: merchandising.announcement,
    trustBadges: [...merchandising.trustBadges],
    featuredProductNames: [...merchandising.featuredProductNames]
  };
}

function normalizeTemplateDesign(template, type = 'store') {
  if (!template) {
    return template;
  }

  const normalized = {
    ...template,
    categories: template.categories ? template.categories.map(category => ({ ...category })) : [],
    products: template.products ? template.products.map(product => ({ ...product })) : []
  };

  if (typeof window !== 'undefined' && window.StoreDesign) {
    window.StoreDesign.applyStoreDesignFields(normalized, {
      storeType: type,
      name: normalized.name,
      description: normalized.description,
      industry: normalized.industry,
      keywords: normalized.keywords
    });
  }

  return normalized;
}

// Get template by ID
function getTemplateLocale(locale) {
  const value = locale || (typeof document !== 'undefined' && document.getElementById?.('business-source-locale')?.value) ||
    (typeof window !== 'undefined' && window.I18N?.currentLanguage) ||
    (typeof document !== 'undefined' && document.documentElement?.lang) || 'es';
  const normalized = String(value).toLowerCase().split('-')[0];
  return ['es', 'en', 'pt'].includes(normalized) ? normalized : 'es';
}

function localizeTemplate(template, locale) {
  if (!template) return template;
  const language = getTemplateLocale(locale);
  const output = { ...template, defaultLocale: language, enabledLocales: [language] };
  const merchandising = localizeTemplateMerchandising(template.id, language);
  if (merchandising) output.merchandising = merchandising;
  if (language === 'es') return output;
  const copy = TEMPLATE_LOCALE_COPY[language]?.[template.id];
  if (!copy) throw new Error(`Missing ${language} template: ${template.id}`);
  const rows = value => value.split(';').map(row => {
    const [name, description] = row.split('|');
    return { name, description };
  });
  const categoryCopy = rows(copy[2]);
  const productCopy = rows(copy[3]);
  if (categoryCopy.length !== template.categories.length || productCopy.length !== template.products.length) {
    throw new Error(`Incomplete ${language} template: ${template.id}`);
  }
  const industryNames = {
    en: { Moda: 'Fashion', Tecnología: 'Technology', Belleza: 'Beauty', Hogar: 'Home', Deportes: 'Sports', Juguetes: 'Toys', Arte: 'Art', Salud: 'Wellness', Educación: 'Education', Comercio: 'Retail', Gastronomía: 'Food' },
    pt: { Moda: 'Moda', Tecnología: 'Tecnologia', Belleza: 'Beleza', Hogar: 'Casa', Deportes: 'Esportes', Juguetes: 'Brinquedos', Arte: 'Arte', Salud: 'Bem-estar', Educación: 'Educação', Comercio: 'Comércio', Gastronomía: 'Gastronomia' }
  };
  return {
    ...output, name: copy[0], description: copy[1], industry: industryNames[language][template.industry] || template.industry,
    categories: template.categories.map((item, index) => ({ ...item, ...categoryCopy[index] })),
    products: template.products.map((item, index) => ({ ...item, ...productCopy[index] }))
  };
}

function getTemplateById(id, locale) {
  const allTemplates = [...STORE_TEMPLATES.stores, ...STORE_TEMPLATES.restaurants];
  const template = allTemplates.find(t => t.id === id);
  const type = STORE_TEMPLATES.restaurants.some(t => t.id === id) ? 'menu' : 'store';
  return normalizeTemplateDesign(localizeTemplate(template, locale), type);
}

// Get templates by type
function getTemplatesByType(type, locale) {
  const templates = type === 'store' ? STORE_TEMPLATES.stores : STORE_TEMPLATES.restaurants;
  return templates.map(template => normalizeTemplateDesign(localizeTemplate(template, locale), type === 'store' ? 'store' : 'menu'));
}

if (typeof window !== 'undefined') {
  window.getTemplateById = getTemplateById;
  window.getTemplatesByType = getTemplatesByType;
}

// Export templates
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { STORE_TEMPLATES, getTemplateById, getTemplatesByType };
}

