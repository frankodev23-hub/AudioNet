const tokenKey = "audionet_access_token";
export const pendingSignupKey = "audionet_pending_signup_email";
export const sessionChangedEvent = "audionet-session-changed";

export function getSessionToken() {
  return localStorage.getItem(tokenKey);
}

export function getServerSessionToken() {
  return undefined;
}

export function subscribeToSession(onChange: () => void) {
  function onStorage(event: StorageEvent) {
    if (event.key === tokenKey || event.key === null) onChange();
  }

  window.addEventListener("storage", onStorage);
  window.addEventListener(sessionChangedEvent, onChange);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(sessionChangedEvent, onChange);
  };
}
