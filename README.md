# Voidmanager-website
Website for Void Manager

## Deployment

- `.github/workflows/deploy.yml` publishes `main` to GitHub Pages, under `/Voidmanager-website/`, as before.
- `.github/workflows/deploy-azure.yml` tests and builds every pull request. On `main` it also deploys to the Azure Static Web App `void-manager-web` (https://purple-mushroom-0ec50d803.6.azurestaticapps.net). That build sets `VITE_BASE=/` (the site is served from the root) and `VITE_API_URL=https://void-manager-api.azurewebsites.net`. The deployment token is the repository secret `AZURE_STATIC_WEB_APPS_API_TOKEN`.
