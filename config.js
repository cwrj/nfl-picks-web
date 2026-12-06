// Deployment-time config. Set apiBaseUrl to the API server origin when the
// static web app is hosted on a different server, e.g. "https://api.example.com".
// Leave empty for same-origin local development (Express serves web + API).
window.NFL_CONFIG = Object.assign(
  { apiBaseUrl: '' },
  window.NFL_CONFIG || {}
);
