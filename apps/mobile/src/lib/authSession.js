import axios from "axios";
import { fetch } from "expo/fetch";

// Utils
import TokenStorage from "@utils/tokenStorage";

// Constants
import { AuthUrls } from "@constants/serviceUrls";

// Config
import Config from "@config";

// One in-flight refresh shared by every caller that gets a 401 at the same time.
let _refreshPromise = null;

async function _requestNewTokens(refreshToken) {
  const response = await axios({
    url: Config.API_SERVICE_URL + AuthUrls.refresh,
    method: "post",
    headers: { "X-Platform": "mobile", "X-Refresh-Token": refreshToken },
  });
  const { accessToken, refreshToken: nextRefreshToken } = response.data.data;
  if (!accessToken || !nextRefreshToken) {
    throw new Error("#refreshAccessToken :: response is missing tokens");
  }
  await TokenStorage.setAccessToken(accessToken);
  await TokenStorage.setRefreshToken(nextRefreshToken);
  return accessToken;
}

/**
 * Swaps the stored refresh token for new tokens.
 *
 * @param {string} refreshToken
 * @returns {Promise<string>} the new access token
 */
export function refreshAccessToken(refreshToken) {
  if (!_refreshPromise) {
    _refreshPromise = _requestNewTokens(refreshToken).finally(() => {
      _refreshPromise = null;
    });
  }
  return _refreshPromise;
}

/**
 * True only when the server itself turned the session down. A lost connection, a timeout or a server
 * error says nothing about the session, so the user must stay signed in.
 *
 * @param {unknown} error  Rejection from refreshAccessToken
 * @returns {boolean}
 */
export function isSessionRejected(error) {
  return [401, 403].includes(error?.response?.status);
}

/**
 * axios for code outside RTK Query. Access tokens last 15 minutes, so a 401 is refreshed and the
 * request sent once more.
 *
 * @param {import("axios").AxiosRequestConfig} request
 * @returns {Promise<import("axios").AxiosResponse>}
 */
export async function requestWithAuth(request) {
  const send = (token) =>
    axios({ ...request, headers: { ...request.headers, "X-Platform": "mobile", Authorization: `Bearer ${token}` } });

  try {
    return await send(await TokenStorage.getAccessToken());
  } catch (ex) {
    const refreshToken = ex.response?.status === 401 ? await TokenStorage.getRefreshToken() : null;
    if (!refreshToken) throw ex;
    return send(await refreshAccessToken(refreshToken));
  }
}

/**
 * Like requestWithAuth, but with expo/fetch: its answer can be read piece by piece, so a large file never has to fit
 * into memory. As with every fetch, an error status does not throw.
 *
 * @param {string} url
 * @param {import("expo/fetch").FetchRequestInit} [options]
 * @returns {Promise<import("expo/fetch").FetchResponse>}
 */
export async function fetchWithAuth(url, options = {}) {
  const send = (token) =>
    fetch(url, {
      ...options,
      headers: { ...options.headers, "X-Platform": "mobile", Authorization: `Bearer ${token}` },
    });

  const response = await send(await TokenStorage.getAccessToken());
  const refreshToken = response.status === 401 ? await TokenStorage.getRefreshToken() : null;
  return refreshToken ? send(await refreshAccessToken(refreshToken)) : response;
}
