// Shared API instance
import { api } from "@rtkQuery/api";

// Constants
import { AuthUrls } from "@constants/serviceUrls";
import { HttpMethods } from "@constants/httpConstants";
import { ApiTagTypes } from "@constants/generalConstants";

// Redux
import { setAuthenticated, setRole, resetAuth } from "@redux-slices/authSlice";
import { resetPhotoBackup } from "@redux-slices/photoBackupSlice";

// Utils
import TokenStorage from "@utils/tokenStorage";
import { TimeUtils } from "@shared-utils/utils";

// Lib
import { claimPhoneData, releasePhoneData } from "@lib/transferOwner";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Photo backup belongs to the user who switched it on, so it is off for a new one. */
async function _claimPhone(userId, isSigningIn, dispatch) {
  if (await claimPhoneData(userId, { isSigningIn })) dispatch(resetPhotoBackup());
}

async function handleAuthSuccess({ data }, dispatch, delayMs = 0) {
  const { accessToken, refreshToken, user } = data.data;
  if (!accessToken || !refreshToken || !user) return;
  await _claimPhone(user.id, true, dispatch);
  await TokenStorage.setAccessToken(accessToken);
  await TokenStorage.setRefreshToken(refreshToken);
  await TokenStorage.setRole(user.role);
  if (delayMs > 0) {
    await TimeUtils.delay(delayMs);
  }
  // A previous session's cached queries (getMe, quota, files…) must not leak
  // into the newly-authenticated identity.
  dispatch(api.util.resetApiState());
  dispatch(setAuthenticated(true));
  dispatch(setRole(user.role));
}

// ---------------------------------------------------------------------------
// Endpoint Definitions
// ---------------------------------------------------------------------------

const loginMutation = () => ({
  query: (credentials) => ({
    url: AuthUrls.login,
    method: HttpMethods.post,
    body: credentials,
    skipAuthRetry: true,
    suppressGlobalError: true,
  }),
  async onQueryStarted(_arg, { dispatch, queryFulfilled }) {
    try {
      const result = await queryFulfilled;
      await handleAuthSuccess(result, dispatch, 1000);
    } catch {
      // login failed — leave state untouched
    }
  },
});

const registerMutation = () => ({
  query: (userData) => ({
    url: AuthUrls.register,
    method: HttpMethods.post,
    body: userData,
    skipAuthRetry: true,
    suppressGlobalError: true,
  }),
  async onQueryStarted(_arg, { dispatch, queryFulfilled }) {
    try {
      const result = await queryFulfilled;
      await handleAuthSuccess(result, dispatch);
    } catch {
      // registration failed — leave state untouched
    }
  },
});

const logoutMutation = () => ({
  queryFn: async (_arg, _api, _extraOptions, baseQuery) => {
    const refreshToken = await TokenStorage.getRefreshToken();
    return baseQuery({
      url: AuthUrls.logout,
      method: HttpMethods.post,
      skipAuthRetry: true,
      suppressGlobalError: true,
      ...(refreshToken && { headers: { "X-Refresh-Token": refreshToken } }),
    });
  },
  async onQueryStarted(_arg, { dispatch, queryFulfilled }) {
    try {
      await queryFulfilled;
      await releasePhoneData().catch(() => {}); // the next user's sign-in empties what is left
      await TokenStorage.clearTokens();
      dispatch(api.util.resetApiState());
      dispatch(resetAuth());
    } catch {
      // logout request failed — leave local session intact so user can retry
    }
  },
});

const getMeQuery = () => ({
  query: () => ({ url: AuthUrls.me, method: HttpMethods.get }),
  transformResponse: (response) => response.data,
  providesTags: [ApiTagTypes.USERS],
  // Users who were signed in before the app stored an owner
  async onQueryStarted(_arg, { dispatch, queryFulfilled }) {
    try {
      const { data } = await queryFulfilled;
      await _claimPhone(data._id ?? data.id, false, dispatch);
    } catch {
      // asked again with the next launch
    }
  },
});

const updateProfileMutation = () => ({
  query: (update) => ({ url: AuthUrls.me, method: HttpMethods.put, body: update }),
  invalidatesTags: [ApiTagTypes.USERS],
});

const updatePasswordMutation = () => ({
  query: (body) => ({
    url: AuthUrls.changePassword,
    method: HttpMethods.put,
    body,
    suppressGlobalError: true,
  }),
  // The change ends every session and starts a new one, so the old tokens no longer work
  async onQueryStarted(_arg, { queryFulfilled }) {
    try {
      const { accessToken, refreshToken } = (await queryFulfilled).data.data;
      await TokenStorage.setAccessToken(accessToken);
      await TokenStorage.setRefreshToken(refreshToken);
    } catch {
      // password not changed — the dialog shows the reason
    }
  },
});

const refreshTokenMutation = () => ({
  query: () => ({ url: AuthUrls.refresh, method: HttpMethods.post }),
});

const forgotPasswordMutation = () => ({
  query: (body) => ({
    url: AuthUrls.forgotPassword,
    method: HttpMethods.post,
    body,
    skipAuthRetry: true,
    suppressGlobalError: true,
  }),
});

const resetPasswordMutation = () => ({
  query: (body) => ({
    url: AuthUrls.resetPassword,
    method: HttpMethods.put,
    body,
    skipAuthRetry: true,
    suppressGlobalError: true,
  }),
  async onQueryStarted(_arg, { dispatch, queryFulfilled }) {
    try {
      const result = await queryFulfilled;
      await handleAuthSuccess(result, dispatch);
    } catch {
      // password not changed — the screen shows the reason
    }
  },
});

// ---------------------------------------------------------------------------
// Inject Endpoints
// ---------------------------------------------------------------------------

export const authApi = api.injectEndpoints({
  endpoints: (builder) => ({
    login: builder.mutation(loginMutation()),
    register: builder.mutation(registerMutation()),
    logout: builder.mutation(logoutMutation()),
    getMe: builder.query(getMeQuery()),
    updateProfile: builder.mutation(updateProfileMutation()),
    updatePassword: builder.mutation(updatePasswordMutation()),
    refreshToken: builder.mutation(refreshTokenMutation()),
    forgotPassword: builder.mutation(forgotPasswordMutation()),
    resetPassword: builder.mutation(resetPasswordMutation()),
  }),
  overrideExisting: false,
});

// Export Hooks
export const {
  useLoginMutation,
  useRegisterMutation,
  useLogoutMutation,
  useGetMeQuery,
  useUpdateProfileMutation,
  useUpdatePasswordMutation,
  useRefreshTokenMutation,
  useForgotPasswordMutation,
  useResetPasswordMutation,
} = authApi;
