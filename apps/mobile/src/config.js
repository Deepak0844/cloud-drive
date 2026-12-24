/**
 * Environment-specific config.
 */

/* global process -- replaced with its value when the app is built */

// Default configuration
const _config = {
  DB_NAME: "app.db",
};

// Production configuration. The address is set when the app is built and is not stored in this public
// repository: EXPO_PUBLIC_API_SERVICE_URL=https://drive.your-domain.com
const _config_prod = {
  ..._config,
  API_SERVICE_URL: process.env.EXPO_PUBLIC_API_SERVICE_URL,
};

// Development configuration
const _config_dev = {
  ..._config,
  API_SERVICE_URL: "http://10.0.2.2:9000",
};

// Pick env-specific configuration
const Config = __DEV__ ? _config_dev : _config_prod;

if (!Config.API_SERVICE_URL) {
  throw new Error("#Config :: EXPO_PUBLIC_API_SERVICE_URL must be set when building a release");
}

export default Config;
