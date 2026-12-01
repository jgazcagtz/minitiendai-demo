// Email notification API for MiniTiendAI
// Sends email notifications to admin when new users register, new payments arrive, or new stores are created.
// Authenticated only — prevents anonymous email-bombing of the admin inbox.

import { FieldValue, getFirestoreDb, handleCors, checkCsrf, checkRateLimit, verifyAuth, escapeHtml, sanitizePrompt, getRequestId, sendError, sendOk } from './lib/auth-middleware.js';
import { sendWelcomeEmail } from './lib/engagement-emails.js';
import { emailProviderConfigured, sendEmail } from './lib/email-sender.js';

const PUBLIC_TYPES = new Set(['new_user']);
const INTERNAL_TYPES = new Set(['new_user', 'new_store']);

function pickString(value, maxLength) {
    if (value === null || value === undefined) return '';
    return sanitizePrompt(value, { maxLength });
}

function validateData(type, data) {
    if (!data || typeof data !== 'object') return null;
    switch (type) {
        case 'new_user':
            if (!data.email || !data.uid) return null;
            return {
                email: pickString(data.email, 200),
                uid: pickString(data.uid, 200),
                createdAt: pickString(data.createdAt, 100) || new Date().toISOString()
            };
        case 'new_payment': {
            const amount = Number(data.amount);
            if (!Number.isFinite(amount) || amount < 0) return null;
            return {
                email: pickString(data.email, 200),
                amount,
                currency: pickString(data.currency, 10) || 'MXN',
                type: pickString(data.type, 80),
                paymentId: pickString(data.paymentId, 200)
            };
        }
        case 'new_store':
            if (!data.storeName) return null;
            return {
                storeName: pickString(data.storeName, 200),
                storeType: pickString(data.storeType, 40),
                ownerEmail: pickString(data.ownerEmail, 200)
            };
        default:
            return null;
    }
}

function buildNotification(type, data) {
    switch (type) {
        case 'new_user':
            return { subject: 'Nuevo usuario registrado en MiniTiendAI', html: generateNewUserEmail(data) };
        case 'new_payment':
            return { subject: 'Nuevo pago recibido en MiniTiendAI', html: generateNewPaymentEmail(data) };
        case 'new_store':
            return { subject: 'Nueva tienda creada en MiniTiendAI', html: generateNewStoreEmail(data) };
        default:
            return null;
    }
}

export async function sendAdminNotification(type, data, { idempotencyKey = '' } = {}) {
    if (!INTERNAL_TYPES.has(type)) throw new Error('Unsupported notification type');
    const safeData = validateData(type, data);
    if (!safeData) throw new Error('Notification data failed validation');

    let notificationRef = null;
    if (idempotencyKey) {
        const safeKey = String(idempotencyKey).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 180);
        notificationRef = getFirestoreDb().collection('_notifications').doc(safeKey);
        const claimed = await getFirestoreDb().runTransaction(async (transaction) => {
            const snapshot = await transaction.get(notificationRef);
            const status = snapshot.exists ? snapshot.data()?.status : null;
            if (status === 'sent' || status === 'pending') return false;
            transaction.set(notificationRef, {
                type,
                status: 'pending',
                updatedAt: FieldValue.serverTimestamp()
            }, { merge: true });
            return true;
        });
        if (!claimed) return { status: 'deduplicated', message: 'Notification already processed' };
    }

    const adminEmail = process.env.ADMIN_EMAIL;
    const emailReady = Boolean(emailProviderConfigured());
    if (!adminEmail || !emailReady) {
        // Honest unavailability: record WHY on the idempotency doc so the gap
        // stays queryable instead of being a silent HTTP-200 no-op (the same
        // honesty contract as telegram/push failure logging).
        if (notificationRef) {
            await notificationRef.set({
                status: 'unavailable',
                reason: adminEmail ? 'email_provider_missing' : 'admin_email_missing',
                updatedAt: FieldValue.serverTimestamp()
            }, { merge: true }).catch(() => {});
        }
        console.warn('[notify] email notifications unavailable:', adminEmail ? 'no email provider configured' : 'ADMIN_EMAIL missing');
        return { status: 'unavailable', message: 'Email notifications are not configured' };
    }

    try {
        const notification = buildNotification(type, safeData);
        const result = await sendEmail({
            to: adminEmail,
            subject: notification.subject,
            html: notification.html
        });
        if (!result.ok) throw new Error(result.error);
        if (notificationRef) {
            await notificationRef.set({ status: 'sent', sentAt: FieldValue.serverTimestamp() }, { merge: true });
        }
        return { status: 'sent', message: 'Email sent' };
    } catch (error) {
        if (notificationRef) {
            await notificationRef.set({ status: 'failed', updatedAt: FieldValue.serverTimestamp() }, { merge: true });
        }
        throw error;
    }
}

export default async function handler(req, res) {
    if (handleCors(req, res)) return;
    if (!checkCsrf(req, res)) return;
    const requestId = getRequestId(req, res);

    if (req.method !== 'POST') {
        return sendError(res, { status: 405, code: 'method_not_allowed', message: 'Method not allowed', requestId });
    }

    const user = await verifyAuth(req, res, { required: true });
    if (!user) return;
    if (!(await checkRateLimit(req, res, { maxRequests: 3, windowMs: 60_000, user }))) return;

    const { type, data } = req.body || {};
    if (!PUBLIC_TYPES.has(type)) {
        return sendError(res, { status: 400, code: 'invalid_type', message: 'Invalid notification type', requestId });
    }

    const safeData = validateData(type, data);
    const tokenEmail = typeof user.email === 'string' ? user.email.trim().toLowerCase() : '';
    if (!safeData || safeData.uid !== user.uid || safeData.email.trim().toLowerCase() !== tokenEmail) {
        return sendError(res, { status: 403, code: 'notification_identity_mismatch', message: 'Notification identity does not match the authenticated user', requestId });
    }

    try {
        const result = await sendAdminNotification(type, safeData, { idempotencyKey: `new-user-${user.uid}` });
        // Activation: the same signup moment delivers the owner-facing
        // welcome email. It awaits (serverless freezes after the response)
        // but never breaks the signup response on its own failure.
        try {
            await sendWelcomeEmail(tokenEmail);
        } catch (welcomeError) {
            console.warn('[notify] welcome email failed:', welcomeError?.message);
        }
        return sendOk(res, result);
    } catch (error) {
        console.error('[notify] delivery failed:', error.message);
        return sendError(res, { status: 502, code: 'email_failed', message: 'Email notification failed', requestId });
    }
}

// Generate email HTML for new user
function generateNewUserEmail(data) {
    const { email, uid, createdAt } = data;
    const date = new Date(createdAt).toLocaleString('es-MX', {
        timeZone: 'America/Mexico_City',
        dateStyle: 'full',
        timeStyle: 'short'
    });
    const safeEmail = escapeHtml(email);
    const safeUid = escapeHtml(uid);

    return `
<!DOCTYPE html>
<html>
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Nuevo Usuario - MiniTiendAI</title>
</head>
<body style="margin: 0; padding: 0; font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; background-color: #f4f4f4;">
    <table role="presentation" style="width: 100%; border-collapse: collapse;">
        <tr>
            <td align="center" style="padding: 40px 0;">
                <table role="presentation" style="width: 600px; max-width: 100%; border-collapse: collapse; background-color: #ffffff; border-radius: 16px; overflow: hidden; box-shadow: 0 4px 20px rgba(0,0,0,0.1);">
                    <!-- Header -->
                    <tr>
                        <td style="background: linear-gradient(135deg, #ff3131, #ff6b6b); padding: 30px 40px; text-align: center;">
                            <h1 style="color: #ffffff; margin: 0; font-size: 28px;">
                                 ¡Nuevo Usuario!
                            </h1>
                        </td>
                    </tr>
                    
                    <!-- Content -->
                    <tr>
                        <td style="padding: 40px;">
                            <p style="color: #333; font-size: 16px; line-height: 1.6; margin: 0 0 20px;">
                                Un nuevo usuario se ha registrado en <strong>MiniTiendAI</strong>:
                            </p>
                            
                            <table role="presentation" style="width: 100%; border-collapse: collapse; background-color: #f8f9fa; border-radius: 12px; overflow: hidden; margin: 20px 0;">
                                <tr>
                                    <td style="padding: 20px;">
                                        <table role="presentation" style="width: 100%; border-collapse: collapse;">
                                            <tr>
                                                <td style="padding: 10px 0; border-bottom: 1px solid #e9ecef;">
                                                    <strong style="color: #666;">Email:</strong>
                                                </td>
                                                <td style="padding: 10px 0; border-bottom: 1px solid #e9ecef; text-align: right;">
                                                    <span style="color: #333; font-weight: 600;">${safeEmail}</span>
                                                </td>
                                            </tr>
                                            <tr>
                                                <td style="padding: 10px 0; border-bottom: 1px solid #e9ecef;">
                                                    <strong style="color: #666;">ID Usuario:</strong>
                                                </td>
                                                <td style="padding: 10px 0; border-bottom: 1px solid #e9ecef; text-align: right;">
                                                    <code style="background: #e9ecef; padding: 4px 8px; border-radius: 4px; font-size: 12px;">${safeUid}</code>
                                                </td>
                                            </tr>
                                            <tr>
                                                <td style="padding: 10px 0;">
                                                    <strong style="color: #666;">Fecha de registro:</strong>
                                                </td>
                                                <td style="padding: 10px 0; text-align: right;">
                                                    <span style="color: #333;">${escapeHtml(date)}</span>
                                                </td>
                                            </tr>
                                        </table>
                                    </td>
                                </tr>
                            </table>

                            <p style="color: #666; font-size: 14px; line-height: 1.6; margin: 20px 0 0;">
                                Puedes ver todos los usuarios en el <a href="https://www.minitiendai.com/admin-dashboard.html" style="color: #ff3131; text-decoration: none; font-weight: 600;">Panel de Administración</a>.
                            </p>
                        </td>
                    </tr>
                    
                    <!-- Footer -->
                    <tr>
                        <td style="background-color: #f8f9fa; padding: 20px 40px; text-align: center; border-top: 1px solid #e9ecef;">
                            <p style="color: #999; font-size: 12px; margin: 0;">
                                Este es un correo automático de MiniTiendAI.<br>
                                © ${new Date().getFullYear()} MiniTiendAI. Todos los derechos reservados.
                            </p>
                        </td>
                    </tr>
                </table>
            </td>
        </tr>
    </table>
</body>
</html>
    `;
}

// Generate email HTML for new payment
function generateNewPaymentEmail(data) {
    const { email, amount, currency, type, paymentId } = data;
    const safeEmail = escapeHtml(email || 'N/A');
    const safeType = escapeHtml(type || 'N/A');
    const safePaymentId = escapeHtml(paymentId);
    const safeCurrency = escapeHtml(currency || 'MXN');
    const safeAmount = Number(amount) || 0;

    return `
<!DOCTYPE html>
<html>
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Nuevo Pago - MiniTiendAI</title>
</head>
<body style="margin: 0; padding: 0; font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; background-color: #f4f4f4;">
    <table role="presentation" style="width: 100%; border-collapse: collapse;">
        <tr>
            <td align="center" style="padding: 40px 0;">
                <table role="presentation" style="width: 600px; max-width: 100%; border-collapse: collapse; background-color: #ffffff; border-radius: 16px; overflow: hidden; box-shadow: 0 4px 20px rgba(0,0,0,0.1);">
                    <!-- Header -->
                    <tr>
                        <td style="background: linear-gradient(135deg, #10b981, #059669); padding: 30px 40px; text-align: center;">
                            <h1 style="color: #ffffff; margin: 0; font-size: 28px;">
                                 ¡Nuevo Pago Recibido!
                            </h1>
                        </td>
                    </tr>
                    
                    <!-- Content -->
                    <tr>
                        <td style="padding: 40px;">
                            <p style="color: #333; font-size: 16px; line-height: 1.6; margin: 0 0 20px;">
                                Se ha recibido un nuevo pago en <strong>MiniTiendAI</strong>:
                            </p>
                            
                            <table role="presentation" style="width: 100%; border-collapse: collapse; background-color: #f8f9fa; border-radius: 12px; overflow: hidden; margin: 20px 0;">
                                <tr>
                                    <td style="padding: 20px;">
                                        <div style="text-align: center; margin-bottom: 20px;">
                                            <span style="font-size: 36px; font-weight: 700; color: #10b981;">$${safeAmount.toFixed(2)} ${safeCurrency}</span>
                                        </div>
                                        <table role="presentation" style="width: 100%; border-collapse: collapse;">
                                            <tr>
                                                <td style="padding: 10px 0; border-bottom: 1px solid #e9ecef;">
                                                    <strong style="color: #666;">Usuario:</strong>
                                                </td>
                                                <td style="padding: 10px 0; border-bottom: 1px solid #e9ecef; text-align: right;">
                                                    <span style="color: #333; font-weight: 600;">${safeEmail}</span>
                                                </td>
                                            </tr>
                                            <tr>
                                                <td style="padding: 10px 0; border-bottom: 1px solid #e9ecef;">
                                                    <strong style="color: #666;">Tipo:</strong>
                                                </td>
                                                <td style="padding: 10px 0; border-bottom: 1px solid #e9ecef; text-align: right;">
                                                    <span style="color: #333;">${safeType}</span>
                                                </td>
                                            </tr>
                                            <tr>
                                                <td style="padding: 10px 0;">
                                                    <strong style="color: #666;">ID Pago:</strong>
                                                </td>
                                                <td style="padding: 10px 0; text-align: right;">
                                                    <code style="background: #e9ecef; padding: 4px 8px; border-radius: 4px; font-size: 12px;">${safePaymentId}</code>
                                                </td>
                                            </tr>
                                        </table>
                                    </td>
                                </tr>
                            </table>
                        </td>
                    </tr>
                    
                    <!-- Footer -->
                    <tr>
                        <td style="background-color: #f8f9fa; padding: 20px 40px; text-align: center; border-top: 1px solid #e9ecef;">
                            <p style="color: #999; font-size: 12px; margin: 0;">
                                Este es un correo automático de MiniTiendAI.<br>
                                © ${new Date().getFullYear()} MiniTiendAI. Todos los derechos reservados.
                            </p>
                        </td>
                    </tr>
                </table>
            </td>
        </tr>
    </table>
</body>
</html>
    `;
}

// Generate email HTML for new store
function generateNewStoreEmail(data) {
    const { storeName, storeType, ownerEmail } = data;
    const safeStoreName = escapeHtml(storeName);
    const safeOwnerEmail = escapeHtml(ownerEmail);

    return `
<!DOCTYPE html>
<html>
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Nueva Tienda - MiniTiendAI</title>
</head>
<body style="margin: 0; padding: 0; font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; background-color: #f4f4f4;">
    <table role="presentation" style="width: 100%; border-collapse: collapse;">
        <tr>
            <td align="center" style="padding: 40px 0;">
                <table role="presentation" style="width: 600px; max-width: 100%; border-collapse: collapse; background-color: #ffffff; border-radius: 16px; overflow: hidden; box-shadow: 0 4px 20px rgba(0,0,0,0.1);">
                    <!-- Header -->
                    <tr>
                        <td style="background: linear-gradient(135deg, #f59e0b, #d97706); padding: 30px 40px; text-align: center;">
                            <h1 style="color: #ffffff; margin: 0; font-size: 28px;">
                                 ¡Nueva Tienda Creada!
                            </h1>
                        </td>
                    </tr>
                    
                    <!-- Content -->
                    <tr>
                        <td style="padding: 40px;">
                            <p style="color: #333; font-size: 16px; line-height: 1.6; margin: 0 0 20px;">
                                Se ha creado una nueva tienda en <strong>MiniTiendAI</strong>:
                            </p>
                            
                            <table role="presentation" style="width: 100%; border-collapse: collapse; background-color: #f8f9fa; border-radius: 12px; overflow: hidden; margin: 20px 0;">
                                <tr>
                                    <td style="padding: 20px;">
                                        <table role="presentation" style="width: 100%; border-collapse: collapse;">
                                            <tr>
                                                <td style="padding: 10px 0; border-bottom: 1px solid #e9ecef;">
                                                    <strong style="color: #666;">Nombre:</strong>
                                                </td>
                                                <td style="padding: 10px 0; border-bottom: 1px solid #e9ecef; text-align: right;">
                                                    <span style="color: #333; font-weight: 600;">${safeStoreName}</span>
                                                </td>
                                            </tr>
                                            <tr>
                                                <td style="padding: 10px 0; border-bottom: 1px solid #e9ecef;">
                                                    <strong style="color: #666;">Tipo:</strong>
                                                </td>
                                                <td style="padding: 10px 0; border-bottom: 1px solid #e9ecef; text-align: right;">
                                                    <span style="color: #333;">${storeType === 'menu' ? 'Menú Digital' : 'Tienda en Línea'}</span>
                                                </td>
                                            </tr>
                                            <tr>
                                                <td style="padding: 10px 0;">
                                                    <strong style="color: #666;">Propietario:</strong>
                                                </td>
                                                <td style="padding: 10px 0; text-align: right;">
                                                    <span style="color: #333;">${safeOwnerEmail}</span>
                                                </td>
                                            </tr>
                                        </table>
                                    </td>
                                </tr>
                            </table>
                        </td>
                    </tr>
                    
                    <!-- Footer -->
                    <tr>
                        <td style="background-color: #f8f9fa; padding: 20px 40px; text-align: center; border-top: 1px solid #e9ecef;">
                            <p style="color: #999; font-size: 12px; margin: 0;">
                                Este es un correo automático de MiniTiendAI.<br>
                                © ${new Date().getFullYear()} MiniTiendAI. Todos los derechos reservados.
                            </p>
                        </td>
                    </tr>
                </table>
            </td>
        </tr>
    </table>
</body>
</html>
    `;
}
