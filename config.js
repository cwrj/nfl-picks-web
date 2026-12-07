// Deployment-time config.
// apiBaseUrl: API server origin when static web is hosted separately.
//   Example: "https://api.example.com"
// basePath: URL base path for GitHub Pages project hosting (no trailing slash).
window.NFL_CONFIG = Object.assign(
  {
    apiBaseUrl: 'https://nfl-picks-api.bonto.page',
    basePath: '/nfl-picks-web',
  },
  window.NFL_CONFIG || {}
);
