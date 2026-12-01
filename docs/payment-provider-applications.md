# Provider application and regional approval packet

Prepared September 12, 2026. This packet records the requested configuration and approval requirements. PayPal's non-binding platform enquiry has now been submitted and accepted for evaluation; no live multiparty approval is claimed. Stripe Payments activation was submitted by the owner, while its separate Connect platform profile remains required. Current evidence is in [launch status](payment-launch-status.md).

## Business description for review

MiniTiendAI (https://minitiendai.com) is a Mexican-operated software service for independent small businesses to create their own online stores and digital menus. Each merchant owns the products, customer relationship, fulfilment, refund and dispute obligations for its sales. A checkout contains one seller. Merchants authorize their own provider accounts; MiniTiendAI proposes an optional fee of 1% of successful integrated payments, with provider processing fees charged separately to the seller. Manual WhatsApp and external payment-link methods remain available without a MiniTiendAI commission.

Initial connected checkout is restricted to approved Mexican merchants and MXN. The intended expansion serves merchants in Latin America, subject to approval for each seller-country and Mexican platform-fee receiving arrangement. The application must not claim that this international arrangement is already approved.

## Provider-specific request

| Provider | Requested setup and approval |
| --- | --- |
| Stripe | Connect SaaS model, existing account OAuth, full seller Dashboard, direct charges, seller-billed processing fees, Stripe responsibility for connected-account negative balances, explicit 1% application fee. Confirm the proposed Mexican platform profile, restricted-key permissions, account pricing and eligible seller countries. Do not request application-fee collection from Brazilian sellers by this Mexican platform. |
| Mercado Pago | Mexican Split 1:1, seller OAuth, hosted Checkout Pro, monetary `marketplace_fee` representing 1%. Confirm eligible KYC/account status, immediate cards/wallet methods, fee/refund behaviour, and whether and how a Mexican platform may collect fees from sellers in each additional Latin American country. Ordinary product availability or Cross Border documentation is insufficient approval. |
| PayPal | Approved Complete Payments Platform/multiparty partner, onboarding before payment, merchant payee, `PAYMENT`, `REFUND`, `PARTNER_FEE`, and `READ_SELLER_DISPUTE` permissions with `platform_fees`; app Customer disputes capability and fresh seller consent for the read-only dispute grant, Mexican platform fee recipient, partner attribution code, supported seller-country/currency combinations and settlement reporting. |

References: [Stripe platform setup](https://docs.stripe.com/connect), [Mercado Pago Split prerequisites](https://www.mercadopago.com.mx/developers/es/docs/split-payments/split-1-1/prerequisites), [PayPal partner application entry](https://developer.paypal.com/platforms/get-started/).

## Information still required from the owner

Applicant name supplied by the owner: **Jorge Manuel Gasca Gutierrez**. Contact email: **jorge@zentixchatbot.cloud** (owner correction). Product/support mailbox: **hola@minitiendai.com**, hosted at Hostinger according to the owner. These details do not establish a company legal name, entity type, or tax identity.

For the submitted PayPal enquiry the owner confirmed annual client payment volume **below US$10 million** and **no active card-processing relationship**. These are the only supplied volume/processor facts; do not infer precise sales, traffic, merchant counts or a live payment history from them.

Use the actual legal entity/business name, legal representative and contact email. Complete tax identity, registered address, banking and identity checks directly in provider-controlled forms. Supply real current merchant count, monthly transaction volume, average ticket, product categories, refund/dispute history and traffic evidence; these metrics have not been measured or invented for this packet. Declare zero/new-service history if that is the true situation.

Before submitting, confirm the public terms/privacy/refund policy and operational support contact accurately describe the service. Review the completed provider form and binding agreements. Do not submit assumptions about sales, regulated product categories, legal identity, banking or international coverage.

## Approval evidence to record

For every activated provider/country pair record the approved platform legal entity, merchant countries/account types, permitted payment methods, fee recipient, settlement currency and FX charges, provider/application fees, refund and chargeback responsibility, provider support contact, and approval date. Store credentials through the deployment secret manager, not in this document.

Activation requires the controls and payment/refund evidence in `docs/integrated-payments-operations.md`. This local implementation does not establish approval, onboarding completion, successful provider sandbox payments, or live settlement.
