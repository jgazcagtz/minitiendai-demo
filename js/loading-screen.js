/**
 * MiniTiendAI Loading Screen
 * A beautiful, animated loading intro screen for site entry and auth transitions
 */

const LOADING_SCREEN_COPY = Object.freeze({
    es: Object.freeze({
        entry: 'Preparando tu experiencia…',
        signin: 'Iniciando sesión…',
        signup: 'Creando tu cuenta…',
        signout: 'Cerrando sesión…',
        loading: 'Cargando…'
    }),
    en: Object.freeze({
        entry: 'Preparing your experience…',
        signin: 'Signing you in…',
        signup: 'Creating your account…',
        signout: 'Signing you out…',
        loading: 'Loading…'
    }),
    pt: Object.freeze({
        entry: 'Preparando sua experiência…',
        signin: 'Entrando…',
        signup: 'Criando sua conta…',
        signout: 'Saindo…',
        loading: 'Carregando…'
    })
});

function loadingScreenText(key) {
    const language = String(document.documentElement.lang || '').toLowerCase();
    const locale = language.startsWith('en') ? 'en' : (language.startsWith('pt') ? 'pt' : 'es');
    return LOADING_SCREEN_COPY[locale][key] || LOADING_SCREEN_COPY.es[key] || key;
}

class LoadingScreen {
    constructor() {
        this.loadingElement = null;
        this.isVisible = false;
        this.minDisplayTime = 150;
        this.fadeOutDuration = 180;
    }

    /**
     * Create the loading screen HTML structure
     */
    createLoadingScreen() {
        if (this.loadingElement) return;

        const loadingHTML = `
      <div id="minitiendai-loading-screen" class="loading-screen">
        <div class="loading-content">
          <!-- Logo Container with Animation -->
          <div class="loading-logo-container">
            <div class="loading-logo-glow"></div>
            <div class="loading-logo loading-brand-mark" aria-hidden="true">MT</div>
            <div class="loading-logo-ring"></div>
            <div class="loading-logo-ring loading-logo-ring-2"></div>
            <div class="loading-logo-ring loading-logo-ring-3"></div>
          </div>
          
          <!-- Loading Text -->
          <div class="loading-text-container">
            <h2 class="loading-title">
              <span class="loading-title-word">Mini</span><span class="loading-title-word loading-title-red">Tiend</span><span class="loading-title-word">AI</span><span class="loading-title-tm">™</span>
            </h2>
            <p class="loading-subtitle" id="loading-message">${loadingScreenText('entry')}</p>
          </div>
          
          <!-- Progress Bar -->
          <div class="loading-progress-container">
            <div class="loading-progress-bar">
              <div class="loading-progress-fill"></div>
              <div class="loading-progress-glow"></div>
            </div>
          </div>
          
          <!-- Floating Particles -->
          <div class="loading-particles">
            <div class="loading-particle"></div>
            <div class="loading-particle"></div>
            <div class="loading-particle"></div>
            <div class="loading-particle"></div>
            <div class="loading-particle"></div>
            <div class="loading-particle"></div>
            <div class="loading-particle"></div>
            <div class="loading-particle"></div>
          </div>
        </div>
      </div>
    `;

        // Create container and append to body
        const container = document.createElement('div');
        container.innerHTML = loadingHTML.trim();
        this.loadingElement = container.firstChild;
        document.body.appendChild(this.loadingElement);
    }

    /**
     * Show the loading screen
     * @param {string} message - Optional message to display
     * @param {string} type - Type of loading: 'entry' | 'signin' | 'signup' | 'signout'
     */
    show(message = null, type = 'entry') {
        if (this.isVisible) return;

        this.createLoadingScreen();
        this.isVisible = true;

        if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
            this.loadingElement.style.display = 'none';
            this.isVisible = false;
            return;
        }

        // Set appropriate message based on type
        const messages = {
            entry: loadingScreenText('entry'),
            signin: loadingScreenText('signin'),
            signup: loadingScreenText('signup'),
            signout: loadingScreenText('signout'),
            loading: loadingScreenText('loading')
        };

        const messageElement = this.loadingElement.querySelector('#loading-message');
        if (messageElement) {
            messageElement.textContent = message || messages[type] || messages.loading;
        }

        // Force reflow
        this.loadingElement.offsetHeight;

        // Show with animation
        requestAnimationFrame(() => {
            this.loadingElement.classList.add('show');
        });

        // Store show time for minimum display time calculation
        this.showTime = Date.now();

        return this;
    }

    /**
     * Hide the loading screen
     * @param {function} callback - Optional callback after hide
     */
    hide(callback = null) {
        if (!this.isVisible || !this.loadingElement) {
            if (callback) callback();
            return;
        }

        // Calculate remaining time to meet minimum display time
        const elapsed = Date.now() - (this.showTime || 0);
        const remainingTime = Math.max(0, this.minDisplayTime - elapsed);

        setTimeout(() => {
            this.loadingElement.classList.add('fade-out');
            this.loadingElement.classList.remove('show');

            setTimeout(() => {
                this.isVisible = false;
                if (this.loadingElement && this.loadingElement.parentNode) {
                    this.loadingElement.remove();
                    this.loadingElement = null;
                }
                if (callback) callback();
            }, this.fadeOutDuration);
        }, remainingTime);

        return this;
    }

    /**
     * Update the loading message
     * @param {string} message - New message to display
     */
    updateMessage(message) {
        if (this.loadingElement) {
            const messageElement = this.loadingElement.querySelector('#loading-message');
            if (messageElement) {
                messageElement.style.opacity = '0';
                setTimeout(() => {
                    messageElement.textContent = message;
                    messageElement.style.opacity = '1';
                }, 200);
            }
        }
        return this;
    }
}

// Create global instance
window.loadingScreen = new LoadingScreen();

/**
 * Show intro loading screen on every page access
 */
function showIntroLoading() {
    // Show loading screen on every page load/reload
    window.loadingScreen.show(loadingScreenText('entry'), 'entry');

    // Wait for page to fully load
    window.addEventListener('load', () => {
        // Add a bit more delay for smooth experience
        setTimeout(() => {
            window.loadingScreen.hide();
        }, 500);
    });

    // Fallback: hide after max time even if load event doesn't fire
    setTimeout(() => {
        window.loadingScreen.hide();
    }, 4000);

    // Hard safety net for throttled timers or missed transition cleanup.
    setTimeout(() => {
        const loading = document.getElementById('minitiendai-loading-screen');
        if (loading) {
            loading.remove();
            window.loadingScreen.loadingElement = null;
            window.loadingScreen.isVisible = false;
        }
    }, 6500);
}

/**
 * Show loading screen for sign in
 */
function showSignInLoading() {
    window.loadingScreen.show(loadingScreenText('signin'), 'signin');
}

/**
 * Show loading screen for sign up
 */
function showSignUpLoading() {
    window.loadingScreen.show(loadingScreenText('signup'), 'signup');
}

/**
 * Show loading screen for sign out
 */
function showSignOutLoading() {
    window.loadingScreen.show(loadingScreenText('signout'), 'signout');
}

/**
 * Hide loading screen
 */
function hideLoadingScreen(callback = null) {
    window.loadingScreen.hide(callback);
}

// Make functions globally available
window.showIntroLoading = showIntroLoading;
window.showSignInLoading = showSignInLoading;
window.showSignUpLoading = showSignUpLoading;
window.showSignOutLoading = showSignOutLoading;
window.hideLoadingScreen = hideLoadingScreen;

// Entry pages render immediately. The loader is reserved for explicit blocking
// operations such as sign-in, sign-up, and sign-out.
