const GTM_CONTAINER_ID_REGEX = /^GTM-[A-Z0-9]{4,16}$/;
const GTM_SCRIPT_ELEMENT_ID = 'temdtudo-gtm-script';

export function parseGtmContainerId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const normalized = raw.trim().toUpperCase();
  if (!GTM_CONTAINER_ID_REGEX.test(normalized)) {
    return null;
  }
  return normalized;
}

export function buildGtmScriptUrl(rawContainerId: unknown): string | null {
  const validId = parseGtmContainerId(rawContainerId);
  if (!validId) return null;
  return `https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(validId)}`;
}

/**
 * Loads Google Tag Manager asynchronously and non-blockingly when a valid
 * GTM container ID is provided (e.g., via VITE_GTM_ID).
 * Never interferes with React rendering, form submission, or the ERP persistence flow.
 */
export function initGoogleTagManager(rawContainerId: unknown): boolean {
  const validId = parseGtmContainerId(rawContainerId);
  if (!validId || typeof window === 'undefined' || typeof document === 'undefined') {
    return false;
  }

  const scriptUrl = buildGtmScriptUrl(validId);
  if (!scriptUrl) return false;

  try {
    if (document.getElementById(GTM_SCRIPT_ELEMENT_ID)) {
      return false;
    }

    if (!Array.isArray(window.dataLayer)) {
      window.dataLayer = [];
    }

    const alreadyStarted = window.dataLayer.some(
      (entry) => entry && entry.event === 'gtm.js'
    );
    if (!alreadyStarted) {
      window.dataLayer.push({
        'gtm.start': Date.now(),
        event: 'gtm.js',
      });
    }

    const script = document.createElement('script');
    script.id = GTM_SCRIPT_ELEMENT_ID;
    script.async = true;
    script.src = scriptUrl;
    script.setAttribute('data-gtm-id', validId);
    script.onerror = () => {
      // Ad-blockers or offline networks must never break the storefront or ERP flow
    };

    const target = document.head || document.body;
    if (!target) return false;
    target.appendChild(script);
    return true;
  } catch {
    return false;
  }
}
