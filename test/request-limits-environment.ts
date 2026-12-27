// Read while the application is being imported, so it is imported first.
process.env.REQUESTS_PER_MINUTE = "25";
process.env.TRUST_PROXY_HOPS = "1";
process.env.ADMIN_ORIGINS = "https://admin.example";
