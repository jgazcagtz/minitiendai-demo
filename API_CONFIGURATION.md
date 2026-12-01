# API Configuration Guide

## Understanding the Errors

### 1. CORS Error
**Error:** `Access to fetch at 'https://your-vercel-app.vercel.app/api/generate-store' from origin 'https://www.minitiendai.com' has been blocked by CORS policy`

**Cause:** The API URL is set to a placeholder (`your-vercel-app.vercel.app`) which doesn't exist. The browser cannot make the request because the domain doesn't exist.

**Solution:** Configure the actual Vercel API URL (see below).

### 2. Network Error (`net::ERR_FAILED`)
**Error:** `Failed to load resource: net::ERR_FAILED`

**Cause:** The placeholder URL doesn't exist, so the network request fails.

**Solution:** Same as CORS error - configure the API URL.

### 3. Runtime.lastError
**Error:** `Unchecked runtime.lastError: The message port closed before a response was received`

**Cause:** This is typically from browser extensions or Chrome DevTools, not your code. It's harmless and can be ignored.

**Solution:** None needed - this is not an error in your application code.

## How to Fix

### Option 1: Configure via Browser Console (Temporary)
Open your browser console on `https://www.minitiendai.com` and run:

```javascript
localStorage.setItem('aiApiUrl', 'https://your-actual-vercel-app.vercel.app/api/generate-store');
```

Replace `your-actual-vercel-app.vercel.app` with your actual Vercel deployment URL.

### Option 2: Update the Code (Permanent)
Edit `js/ai-assistant.js` and update line 23:

```javascript
const productionUrl = 'https://your-actual-vercel-app.vercel.app/api/generate-store';
```

Replace `your-actual-vercel-app.vercel.app` with your actual Vercel deployment URL.

### Option 3: Deploy API to Same Domain
If you want to host the API on the same domain (`www.minitiendai.com`), you can:

1. Use Firebase Cloud Functions instead of Vercel
2. Or configure a subdomain like `api.minitiendai.com`
3. Or use a relative path if hosting on the same server

## Deploying the API to Vercel

1. **Create a Vercel account** (if you don't have one)
2. **Install Vercel CLI:**
   ```bash
   npm i -g vercel
   ```
3. **Deploy the API:**
   ```bash
   cd api
   vercel
   ```
4. **Set Environment Variable:**
   - Go to your Vercel project settings
   - Add `DEEPSEEK_API_KEY` with your DeepSeek API key
5. **Get your deployment URL:**
   - After deployment, Vercel will give you a URL like `https://your-project.vercel.app`
   - Your API endpoint will be: `https://your-project.vercel.app/api/generate-store`
6. **Update the configuration** using Option 1 or 2 above

## Testing the Configuration

After configuring the API URL, test it by:

1. Opening the browser console
2. Checking for the message: `✅ API URL configured: https://...`
3. Trying to generate a store using StoreCraft AI

## AI Provider Cascade (api/lib/ai-providers.js)

Providers are tried in priority order with a circuit breaker and shared deadline:

- `CEREBRAS_API_KEY` → `gpt-oss-120b` (native json_schema, fastest)
- `GLM_API_KEY` (or `ZAI_API_KEY`) → `glm-4.5-flash` (free tier, before the paid fallback; optional `GLM_BASE_URL`)
- `DEEPSEEK_API_KEY` → `deepseek-flash` (cheapest, streaming, thinking disabled)

Order is `AI_PROVIDER_PRIORITY` (default `cerebras,glm,deepseek`). A task can pin
its own order with `AI_PROVIDER_PRIORITY_<TASK>` — production sets
`AI_PROVIDER_PRIORITY_CHATBOT=deepseek,cerebras` so the per-store assistant
chats on DeepSeek flash while JSON-heavy generation stays on Cerebras.

## Current Status

- ✅ CORS headers are properly configured in the API file
- ✅ Error handling has been improved with better messages
- ✅ API URL can be configured via localStorage or code
- ⚠️ API URL needs to be set to your actual Vercel deployment

## Need Help?

If you need assistance:
- Check the browser console for detailed error messages
- Verify your Vercel deployment is active
- Ensure at least one of `CEREBRAS_API_KEY`, `GLM_API_KEY` or `DEEPSEEK_API_KEY` is set in Vercel environment variables
- Contact support: support@minitiendai.com

