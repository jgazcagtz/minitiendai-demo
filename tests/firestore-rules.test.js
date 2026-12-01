import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assertFails, assertSucceeds, initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { collection, deleteDoc, doc, getDoc, getDocs, query, runTransaction, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const describeRules = process.env.FIRESTORE_EMULATOR_HOST ? describe : describe.skip;

describeRules('Firestore production rules', () => {
  let env;
  beforeAll(async () => {
    env = await initializeTestEnvironment({
      projectId: 'minitiendai-rules-test',
      firestore: { rules: readFileSync(join(repoRoot, 'firestore.rules'), 'utf8') }
    });
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await setDoc(doc(db, 'users/u1'), {
        isSuperAdmin: false,
        hasMultipleStores: false,
        storeCount: 1,
        storesCreated: 1,
        subscriptionStatus: 'free'
      });
      await setDoc(doc(db, 'stores/store1'), {
        userId: 'u1',
        name: 'Store',
        storeType: 'store',
        creationSource: 'manual',
        publicationStatus: 'draft',
        deployed: false,
        views: 0
      });
      await setDoc(doc(db, 'stores/store2'), {
        userId: 'u2',
        name: 'Other Store',
        storeType: 'store',
        creationSource: 'manual'
      });
      await setDoc(doc(db, 'products/p1'), { ownerId: 'u1', storeId: 'store1', name: 'Product', price: 10 });
      await setDoc(doc(db, 'categories/c1'), { ownerId: 'u1', storeId: 'store1', name: 'Category' });
      await setDoc(doc(db, 'orders/o1'), {
        ownerId: 'u1',
        storeId: 'store1',
        orderNumber: 'PED-1',
        status: 'pending',
        total: 10
      });
      await setDoc(doc(db, 'stores/store1/reviews/r1'), { rating: 5, comment: 'Great' });
      await setDoc(doc(db, 'stores/published-store'), {
        userId: 'u2', name: 'Published', publicationStatus: 'published', deployed: true, views: 0
      });
      await setDoc(doc(db, 'products/published-product'), {
        ownerId: 'u2', storeId: 'published-store', name: 'Public product', price: 20
      });
      await setDoc(doc(db, 'categories/published-category'), {
        ownerId: 'u2', storeId: 'published-store', name: 'Public category'
      });
      await setDoc(doc(db, 'stores/published-store/reviews/r1'), { rating: 5, comment: 'Public review' });
      await setDoc(doc(db, 'stores/legacy-published'), {
        userId: 'u2', name: 'Legacy', deployed: true, views: 0
      });
      await setDoc(doc(db, 'stores/legacy-locales'), {
        userId: 'u1', name: 'Legacy multilingual store', defaultLocale: 'es',
        enabledLocales: ['es', 'pt'], translations: { pt: { name: 'Loja', seo: { metaTitle: 'Loja em português' } } }
      });
      await setDoc(doc(db, 'stores/stale-legacy-draft'), {
        userId: 'u2', name: 'Draft wins', publicationStatus: 'draft', deployed: true, published: true, views: 0
      });
      await setDoc(doc(db, 'stores/store1/coupons/c1'), { code: 'SECRET', active: true });
      await setDoc(doc(db, 'subscriptions/u1'), { status: 'free' });
      for (const collection of ['paymentConnections', 'paymentConnectionVersions', 'paymentLedger', 'paymentEvents', 'paymentRefunds', '_payment_oauth']) {
        await setDoc(doc(db, `${collection}/protected`), { ownerId: 'u1', storeId: 'store1', amountMinor: 1000 });
      }
      await setDoc(doc(db, 'custom_domains/example.com'), {
        hostname: 'example.com', ownerId: 'u1', storeId: 'store1', status: 'active'
      });
      await setDoc(doc(db, 'custom_domain_events/event1'), {
        event: 'domain_active', ownerId: 'u1', storeId: 'store1'
      });
      await setDoc(doc(db, 'product_events/event1'), {
        event: 'affiliate_click', ownerId: 'u1', storeId: 'store1'
      });
      // Premium + omnichannel sprint: server-only collections.
      for (const collection of ['premium_ledger', 'agent_sessions', 'agent_session_archive', 'support_premium',
        'twilio_channels', 'marketing_unsubscribes', 'marketing_campaigns']) {
        await setDoc(doc(db, `${collection}/protected`), { ownerId: 'u1', storeId: 'store1', status: 'sent' });
      }
      // W12 Auto-SEO: only PUBLISHED posts are public.
      await setDoc(doc(db, 'seo_posts/post-pub'), { storeId: 'store1', status: 'published', title: 'Post', slug: 'post' });
      await setDoc(doc(db, 'seo_posts/post-draft'), { storeId: 'store1', status: 'draft', title: 'Draft', slug: 'draft' });
    });
  }, 30_000);
  afterAll(async () => env?.cleanup());

  it('denies direct store creation and authoritative counter updates', async () => {
    const db = env.authenticatedContext('u1').firestore();
    await assertFails(setDoc(doc(db, 'stores/store2'), { userId: 'u1', name: 'Second', storeType: 'menu' }));
    await assertFails(updateDoc(doc(db, 'users/u1'), { storeCount: 0, storesCreated: 0 }));
  });

  it('denies client writes to AI usage counters and identity fields on users (audit A2)', async () => {
    const db = env.authenticatedContext('u1').firestore();
    await assertFails(updateDoc(doc(db, 'users/u1'), { aiGenerationCount: 999 }));
    await assertFails(updateDoc(doc(db, 'users/u1'), { aiFeatureUsed: true }));
    await assertFails(updateDoc(doc(db, 'users/u1'), { email: 'attacker@example.com' }));
    await assertFails(updateDoc(doc(db, 'users/u1'), { createdAt: new Date() }));
    // hasPaymentAccess is a PayPal-era privilege flag: only super admins
    // (server-side Admin SDK path) may set it (perf audit 2026-10-18).
    await assertFails(updateDoc(doc(db, 'users/u1'), { hasPaymentAccess: true }));
    // Benign profile writes must keep working.
    await assertSucceeds(updateDoc(doc(db, 'users/u1'), { lastAIGenerationAt: new Date() }));
  });

  it('allow-lists every owner store edit — a future server field fails closed (audit deny-list leak)', async () => {
    const db = env.authenticatedContext('u1').firestore();
    // Unknown/new server-owned fields must never become client-writable.
    await assertFails(updateDoc(doc(db, 'stores/store1'), { someFutureServerField: 'x' }));
    await assertFails(updateDoc(doc(db, 'stores/store1'), { telegramChatId: '123456789' }));
    await assertFails(updateDoc(doc(db, 'stores/store1'), { hasPaymentAccess: true }));
    await assertFails(updateDoc(doc(db, 'stores/store1'), { views: 9999 }));
    // Merchant-editable fields keep working.
    await assertSucceeds(updateDoc(doc(db, 'stores/store1'), { name: 'Nuevo nombre', whatsappNumber: '5215512345678' }));
  });

  it('allows the REAL saveStoreSettings payload (2026-11-10 P0: updatedAt alone denied every save)', async () => {
    const db = env.authenticatedContext('u1').firestore();
    // Exact top-level field union js/dashboard.js saveStoreSettings writes
    // (incl. StoreDesign.applyStoreDesignFields). A new form field MUST be
    // added here AND to the rules allow-list, or merchant settings saves get
    // permission-denied in production.
    await assertSucceeds(updateDoc(doc(db, 'stores/store1'), {
      name: 'Nuevo nombre',
      description: 'Descripcion',
      industry: 'Cafe',
      keywords: ['cafe'],
      email: 'owner@example.com',
      phone: '+525500000000',
      address: 'Av. Siempreviva 742',
      whatsappNumber: '5215512345678',
      logo: '', logoUrl: '',
      theme: 'modern',
      designPreset: 'essentials',
      designSettings: { heroStyle: 'centered', cardStyle: 'soft', density: 'comfortable', fontPairing: 'modern' },
      designVersion: 3,
      merchandising: { heroHeadline: 'Bienvenidos', trustBadges: ['Envíos'] },
      instagram: '', facebook: '', tiktok: '', twitter: '', youtube: '', linkedin: '',
      currency: 'MXN',
      hours: 'Lun-Vie 9-6',
      paypalMeLink: 'https://paypal.me/x',
      mercadoPagoLink: 'https://mp.example/link',
      returnPolicyDays: 15,
      seo: { title: 't', description: 'd' },
      shipping: { enabled: true, flatRate: 50, freeShippingThreshold: null, pickupEnabled: false, pickupAddress: '' },
      assistant: { enabled: true, name: 'Ayu', tone: 'friendly', greeting: 'Hola', instructions: '', avatar: '', quickQuestions: [] },
      updatedAt: new Date()
    }));
    // updatedAt always changes on every save — it alone must never deny.
    await assertSucceeds(updateDoc(doc(db, 'stores/store1'), { updatedAt: new Date() }));
  });

  it('allow-lists owner user edits to the consent trail only (audit deny-list leak)', async () => {
    const db = env.authenticatedContext('u1').firestore();
    await assertFails(updateDoc(doc(db, 'users/u1'), { planId: 'pro' }));
    await assertFails(updateDoc(doc(db, 'users/u1'), { hasPaymentAccess: true }));
    await assertFails(updateDoc(doc(db, 'users/u1'), { aiGenerationCount: 999999 }));
    await assertFails(updateDoc(doc(db, 'users/u1'), { someFutureServerField: 'x' }));
    await assertSucceeds(updateDoc(doc(db, 'users/u1'), {
      termsAcceptedAt: new Date(), termsVersion: '2026-01', privacyAcceptedAt: new Date(), privacyVersion: '2026-01'
    }));
  });

  it('keeps ownership fields immutable', async () => {
    const db = env.authenticatedContext('u1').firestore();
    await assertFails(updateDoc(doc(db, 'stores/store1'), { userId: 'u2' }));
    await assertFails(updateDoc(doc(db, 'stores/store1'), { storeType: 'menu' }));
    await assertFails(updateDoc(doc(db, 'stores/store1'), { creationSource: 'ai' }));
    await assertSucceeds(updateDoc(doc(db, 'stores/store1'), { name: 'Updated Store' }));
    await assertFails(updateDoc(doc(db, 'products/p1'), { ownerId: 'u2' }));
    await assertSucceeds(updateDoc(doc(db, 'products/p1'), { name: 'Updated', ownerId: 'u1', storeId: 'store1' }));
  });

  it('denies client writes of telegramChatId on stores (audit A3)', async () => {
    const db = env.authenticatedContext('u1').firestore();
    await assertFails(updateDoc(doc(db, 'stores/store1'), { telegramChatId: '123456789' }));
    await assertSucceeds(updateDoc(doc(db, 'stores/store1'), { whatsappNumber: '5215512345678' }));
  });

  it('hard-delete of reviews is super-admin only (audit B1)', async () => {
    const owner = env.authenticatedContext('u1').firestore();
    await assertFails(deleteDoc(doc(owner, 'stores/store1/reviews/r1')));
    const admin = env.authenticatedContext('admin-user', { admin: true }).firestore();
    await assertSucceeds(deleteDoc(doc(admin, 'stores/store1/reviews/r1')));
  });

  it('requires support userEmail to match the verified account email (audit B7)', async () => {
    const author = env.authenticatedContext('u1', { email: 'real@example.com' }).firestore();
    const base = {
      userId: 'u1', userEmail: 'real@example.com', subject: 'technical',
      message: 'help', status: 'new', createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
      adminNotes: ''
    };
    await assertFails(setDoc(doc(author, 'support_messages/s1'), { ...base, userEmail: 'spoofed@example.com' }));
    await assertSucceeds(setDoc(doc(author, 'support_messages/s2'), base));
  });

  it('requires server activation for new languages and preserves legacy locales during normal settings edits', async () => {
    const owner = env.authenticatedContext('u1').firestore();
    const admin = env.authenticatedContext('admin-user', { admin: true }).firestore();
    for (const db of [owner, admin]) {
      await assertFails(updateDoc(doc(db, 'stores/legacy-locales'), { defaultLocale: 'en' }));
      await assertFails(updateDoc(doc(db, 'stores/legacy-locales'), { enabledLocales: ['es', 'pt', 'en'] }));
      await assertFails(updateDoc(doc(db, 'stores/legacy-locales'), { enabledLocales: ['es'] }));
      await assertFails(updateDoc(doc(db, 'stores/legacy-locales'), { 'translations.pt.seo.metaTitle': 'Unreviewed replacement' }));
      await assertFails(updateDoc(doc(db, 'stores/legacy-locales'), { 'translations.en': { name: 'Unreviewed language' } }));
    }
    await assertSucceeds(updateDoc(doc(owner, 'stores/legacy-locales'), {
      name: 'Updated source name', seo: { metaTitle: 'Metadatos editados' },
      defaultLocale: 'es', enabledLocales: ['es', 'pt']
    }));
    const store = (await getDoc(doc(owner, 'stores/legacy-locales'))).data();
    expect(store.defaultLocale).toBe('es');
    expect(store.enabledLocales).toEqual(['es', 'pt']);
    expect(store.translations.pt.seo.metaTitle).toBe('Loja em português');
  });

  it('centralizes lifecycle transitions and store deletion in the server API', async () => {
    const ownerDb = env.authenticatedContext('u1').firestore();
    const adminDb = env.authenticatedContext('admin-user', { admin: true }).firestore();

    await assertFails(updateDoc(doc(ownerDb, 'stores/store1'), {
      lifecycleStatus: 'archived',
      archivedAt: serverTimestamp()
    }));
    await assertFails(updateDoc(doc(adminDb, 'stores/store1'), { lifecycleStatus: 'archived' }));
    await assertFails(deleteDoc(doc(ownerDb, 'stores/store1')));
    await assertFails(deleteDoc(doc(adminDb, 'stores/store1')));
    await assertSucceeds(updateDoc(doc(ownerDb, 'stores/store1'), { description: 'Edición normal permitida' }));
  });

  it('centralizes custom-domain reservations and store activation fields in the server API', async () => {
    const ownerDb = env.authenticatedContext('u1').firestore();
    const adminDb = env.authenticatedContext('admin-user', { admin: true }).firestore();
    const publicDb = env.unauthenticatedContext().firestore();

    await assertFails(getDoc(doc(ownerDb, 'custom_domains/example.com')));
    await assertFails(getDoc(doc(adminDb, 'custom_domains/example.com')));
    await assertFails(getDoc(doc(publicDb, 'custom_domains/example.com')));
    await assertFails(setDoc(doc(ownerDb, 'custom_domains/attacker.example.com'), {
      hostname: 'attacker.example.com', ownerId: 'u1', storeId: 'store1', status: 'active'
    }));
    await assertFails(updateDoc(doc(ownerDb, 'stores/store1'), {
      customDomain: 'attacker.example.com', customDomainStatus: 'active'
    }));
    await assertFails(updateDoc(doc(adminDb, 'stores/store1'), {
      customDomain: 'admin.example.com', customDomainStatus: 'active'
    }));
    await assertFails(getDoc(doc(ownerDb, 'custom_domain_events/event1')));
    await assertFails(getDoc(doc(ownerDb, 'product_events/event1')));
  });

  it('centralizes order archive/restore/delete in the server API', async () => {
    const ownerDb = env.authenticatedContext('u1').firestore();
    const adminDb = env.authenticatedContext('admin-user', { admin: true }).firestore();

    await assertFails(updateDoc(doc(ownerDb, 'orders/o1'), {
      orderLifecycleStatus: 'archived',
      archivedAt: serverTimestamp()
    }));
    await assertFails(updateDoc(doc(adminDb, 'orders/o1'), { orderLifecycleStatus: 'archived' }));
    await assertFails(deleteDoc(doc(ownerDb, 'orders/o1')));
    await assertFails(deleteDoc(doc(adminDb, 'orders/o1')));
    await assertFails(updateDoc(doc(ownerDb, 'orders/o1'), { status: 'processing' }));
    await assertFails(setDoc(doc(ownerDb, 'orders/o2'), {
      ownerId: 'u1',
      storeId: 'store1',
      orderNumber: 'PED-2',
      orderLifecycleStatus: 'archived'
    }));
  });

  it('binds new products and categories to a store the caller owns', async () => {
    const db = env.authenticatedContext('u1').firestore();
    await assertSucceeds(setDoc(doc(db, 'products/owned-product'), {
      ownerId: 'u1',
      storeId: 'store1',
      name: 'Owned product',
      price: 10
    }));
    await assertSucceeds(setDoc(doc(db, 'categories/owned-category'), {
      ownerId: 'u1',
      storeId: 'store1',
      name: 'Owned category'
    }));

    await assertFails(setDoc(doc(db, 'products/injected-product'), {
      ownerId: 'u1',
      storeId: 'store2',
      name: 'Injected product',
      price: 10
    }));
    await assertFails(setDoc(doc(db, 'categories/injected-category'), {
      ownerId: 'u1',
      storeId: 'store2',
      name: 'Injected category'
    }));
  });

  it('uses the custom admin claim as the authoritative role', async () => {
    const legacyFlagOnly = env.authenticatedContext('u1').firestore();
    await assertFails(setDoc(doc(legacyFlagOnly, 'stores/legacy-admin-store'), {
      userId: 'u1',
      name: 'Legacy Admin Store',
      storeType: 'menu'
    }));

    const adminDb = env.authenticatedContext('admin-user', { admin: true }).firestore();
    await assertFails(setDoc(doc(adminDb, 'stores/admin-store'), {
      userId: 'someone-else',
      name: 'Admin Store',
      storeType: 'store'
    }));
    await assertSucceeds(updateDoc(doc(adminDb, 'stores/store1'), { storeType: 'menu' }));
  });

  it('blocks public coupon enumeration and direct public writes', async () => {
    const publicDb = env.unauthenticatedContext().firestore();
    await assertFails(getDoc(doc(publicDb, 'stores/store1/coupons/c1')));
    await assertFails(
      setDoc(doc(publicDb, 'stores/store1/reviews/r1'), { productId: 'p1', rating: 5, reviewerName: 'A', comment: 'B' })
    );
    await assertFails(setDoc(doc(publicDb, 'leads/l1'), { name: 'A', email: 'a@example.com' }));
  });

  it('keeps raw storefront documents private and rejects anonymous view writes', async () => {
    const publicDb = env.unauthenticatedContext().firestore();
    await assertFails(getDoc(doc(publicDb, 'stores/published-store')));
    await assertFails(getDoc(doc(publicDb, 'stores/legacy-published')));
    await assertFails(getDoc(doc(publicDb, 'stores/store1')));
    await assertFails(getDoc(doc(publicDb, 'stores/stale-legacy-draft')));

    await assertFails(getDoc(doc(publicDb, 'products/published-product')));
    await assertFails(getDoc(doc(publicDb, 'categories/published-category')));
    await assertFails(getDoc(doc(publicDb, 'stores/published-store/reviews/r1')));
    await assertFails(getDoc(doc(publicDb, 'products/p1')));
    await assertFails(getDoc(doc(publicDb, 'categories/c1')));
    await assertFails(getDoc(doc(publicDb, 'stores/store1/reviews/r1')));

    await assertFails(updateDoc(doc(publicDb, 'stores/published-store'), {
      views: 1,
      lastViewedAt: serverTimestamp()
    }));
  });

  it('allows owners and admins to preview canonical drafts', async () => {
    const ownerDb = env.authenticatedContext('u1').firestore();
    const adminDb = env.authenticatedContext('admin-user', { admin: true }).firestore();
    await assertSucceeds(getDoc(doc(ownerDb, 'stores/store1')));
    await assertSucceeds(getDoc(doc(ownerDb, 'products/p1')));
    await assertSucceeds(getDoc(doc(adminDb, 'stores/store1')));
    await assertSucceeds(getDoc(doc(adminDb, 'categories/c1')));
  });

  it('accepts canonical support tickets and rejects hostile create fields', async () => {
    // Audit B7: userEmail must equal the verified account email (token claim).
    const db = env.authenticatedContext('u1', { email: 'user@example.com' }).firestore();
    const validTicket = {
      userId: 'u1',
      userEmail: 'user@example.com',
      subject: 'technical',
      message: 'La pantalla no carga',
      status: 'new',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      adminNotes: '',
      replies: [],
      userRead: true
    };

    await assertSucceeds(setDoc(doc(db, 'support_messages/valid-dashboard-ticket'), validTicket));
    await assertSucceeds(setDoc(doc(db, 'support_messages/valid-landing-ticket'), {
      userId: 'u1',
      userEmail: 'user@example.com',
      subject: 'setup',
      message: 'Necesito ayuda para configurar mi tienda',
      status: 'new',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      adminNotes: ''
    }));
    await assertFails(setDoc(doc(db, 'support_messages/hostile-subject'), {
      ...validTicket,
      subject: '<svg onload=alert(1)>'
    }));
    await assertFails(setDoc(doc(db, 'support_messages/hostile-status'), {
      ...validTicket,
      status: '<img src=x onerror=alert(1)>'
    }));
    await assertFails(setDoc(doc(db, 'support_messages/extra-field'), {
      ...validTicket,
      elevatedRole: 'admin'
    }));
    await assertFails(setDoc(doc(db, 'support_messages/wrong-message-type'), {
      ...validTicket,
      message: 42
    }));
    await assertFails(setDoc(doc(db, 'support_messages/oversized-message'), {
      ...validTicket,
      message: 'x'.repeat(5001)
    }));
  });

  it('allows subscription reads but denies customer writes', async () => {
    const db = env.authenticatedContext('u1').firestore();
    await assertSucceeds(getDoc(doc(db, 'subscriptions/u1')));
    await assertFails(updateDoc(doc(db, 'subscriptions/u1'), { status: 'paid' }));
  });

  it('keeps marketplace credentials, ledger, OAuth state and refund journals private even from admin browsers', async () => {
    const contexts = [env.unauthenticatedContext(), env.authenticatedContext('u1'),
      env.authenticatedContext('other'), env.authenticatedContext('admin-user', { admin: true })];
    for (const context of contexts) {
      const db = context.firestore();
      for (const collection of ['paymentConnections', 'paymentConnectionVersions', 'paymentLedger', 'paymentEvents', 'paymentRefunds', '_payment_oauth']) {
        await assertFails(getDoc(doc(db, `${collection}/protected`)));
        await assertFails(setDoc(doc(db, `${collection}/forged`), { ownerId: 'u1', storeId: 'store1', status: 'paid', amountMinor: 1 }));
        await assertFails(updateDoc(doc(db, `${collection}/protected`), { amountMinor: 1 }));
        await assertFails(deleteDoc(doc(db, `${collection}/protected`)));
      }
    }
  });

  it('keeps the premium sprint\u2019s server-only collections private: plan ledger, agent sessions, support tickets, Twilio channels and marketing lists', async () => {
    const contexts = [env.unauthenticatedContext(), env.authenticatedContext('u1'),
      env.authenticatedContext('other'), env.authenticatedContext('admin-user', { admin: true })];
    const collections = ['premium_ledger', 'agent_sessions', 'agent_session_archive', 'support_premium',
      'twilio_channels', 'marketing_unsubscribes', 'marketing_campaigns'];
    for (const context of contexts) {
      const db = context.firestore();
      for (const name of collections) {
        // A self-granted plan, a forged buyer opt-in list or a Twilio auth
        // token must never be readable or writable from a browser.
        await assertFails(getDoc(doc(db, `${name}/protected`)));
        await assertFails(getDocs(query(collection(db, name))));
        await assertFails(setDoc(doc(db, `${name}/forged`), { ownerId: 'u1', storeId: 'store1', plan: 'premium' }));
        await assertFails(updateDoc(doc(db, `${name}/protected`), { plan: 'premium' }));
        await assertFails(deleteDoc(doc(db, `${name}/protected`)));
      }
    }
  });

  it('exposes published Auto-SEO posts to visitors and hides drafts and writes (W12)', async () => {
    const anonymous = env.unauthenticatedContext().firestore();
    await assertSucceeds(getDoc(doc(anonymous, 'seo_posts/post-pub')));
    await assertFails(getDoc(doc(anonymous, 'seo_posts/post-draft')));
    const owner = env.authenticatedContext('u1').firestore();
    await assertFails(getDoc(doc(owner, 'seo_posts/post-draft')));
    await assertFails(setDoc(doc(owner, 'seo_posts/forged'), { storeId: 'store1', status: 'published', title: 'x', slug: 'x' }));
    await assertFails(updateDoc(doc(owner, 'seo_posts/post-pub'), { status: 'draft' }));
    await assertFails(deleteDoc(doc(owner, 'seo_posts/post-pub')));
    await assertFails(getDocs(query(collection(anonymous, 'seo_posts')))); // unfiltered listing must fail
  });

  it('denies owner client order transactions and protects inventory journal fields', async () => {
    const ownerDb = env.authenticatedContext('u1').firestore();
    const orderRef = doc(ownerDb, 'orders/manual-operation-1');
    const order = {
      ownerId: 'u1',
      storeId: 'store1',
      clientOperationId: 'manual-operation-1',
      orderNumber: 'PED-RULES-001',
      status: 'pending',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    };

    await assertFails(runTransaction(ownerDb, async transaction => {
      const snapshot = await transaction.get(orderRef);
      if (!snapshot.exists()) transaction.set(orderRef, order);
    }));
    await assertFails(runTransaction(ownerDb, async transaction => {
      const snapshot = await transaction.get(orderRef);
      if (!snapshot.exists()) transaction.set(orderRef, order);
    }));

    const otherDb = env.authenticatedContext('u2').firestore();
    await assertFails(getDoc(doc(otherDb, 'orders/manual-operation-1')));
  });
  it('protects server publication, daily metrics and translation drafts', async () => {
    const owner = env.authenticatedContext('u1').firestore();
    const admin = env.authenticatedContext('admin-user', { admin: true }).firestore();
    for (const db of [owner, admin]) {
      for (const patch of [{ firstPublishedAt: serverTimestamp() }, { publicationStatus: 'published' }, { views: 1 }, { metricsStartedAt: serverTimestamp() }, { acquisition: { consented: true, topic: 'forged' } }, { pendingTranslations: {} }, { translationSourceHashes: {} }]) {
        await assertFails(updateDoc(doc(db, 'stores/store1'), patch));
      }
      await assertFails(setDoc(doc(db, 'stores/store1/metricsDaily/2026-09-05'), { views: 50 }));
      await assertFails(setDoc(doc(db, '_order_operations/op'), { orderId: 'o1' }));
      await assertFails(updateDoc(doc(db, 'orders/o1'), { inventoryAccounting: { version: 1, balances: {} } }));
      await assertFails(updateDoc(doc(db, 'orders/o1'), { total: 0 }));
      for (const path of ['products/p1', 'categories/c1']) {
        await assertFails(updateDoc(doc(db, path), { pendingTranslations: { en: { name: 'Unsafe' } } }));
      }
    }
    await assertSucceeds(updateDoc(doc(owner, 'products/p1'), { translations: { en: { name: 'Reviewed' } } }));
    await assertFails(setDoc(doc(owner, 'products/draft-bypass'), { storeId: 'store1', ownerId: 'u1', pendingTranslations: {} }));
    await assertFails(setDoc(doc(owner, 'categories/draft-bypass'), { storeId: 'store1', ownerId: 'u1', translationSourceHashes: {} }));
  });

});
