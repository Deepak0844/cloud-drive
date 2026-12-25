// Shared API instance
import { api } from "@rtkQuery/api";

// Utils
import { PagingUtils, UrlUtils } from "@shared-utils/utils";

// Constants
import { AdminUrls } from "@constants/serviceUrls";
import { HttpMethods } from "@constants/httpConstants";
import { ApiTagTypes } from "@constants/generalConstants";

// Transformer
import AdminTransformer from "./adminTransformer";

// Pages are joined by id, and the server names the key of users and quota requests _id
function transformPage(response) {
  const { items, pagination } = AdminTransformer.transformList(response);
  return { items: items.map((item) => ({ ...item, id: item._id })), pagination };
}

// ---------------------------------------------------------------------------
// Endpoint Definitions
// ---------------------------------------------------------------------------

const getUsersQuery = () => ({
  query: ({ pageParam }) => ({ url: AdminUrls.users, params: { pg: pageParam } }),
  transformResponse: transformPage,
  infiniteQueryOptions: PagingUtils.infiniteQueryOptions,
  providesTags: [ApiTagTypes.ADMIN_USERS],
});

const updateUserQuotaMutation = () => ({
  query: ({ id, quota_bytes }) => ({
    url: UrlUtils.format(AdminUrls.userQuota, { id }),
    method: HttpMethods.patch,
    body: { quota_bytes },
  }),
  invalidatesTags: [ApiTagTypes.ADMIN_USERS, ApiTagTypes.QUOTA],
});

const updateUserStatusMutation = () => ({
  query: ({ id, is_active }) => ({
    url: UrlUtils.format(AdminUrls.userStatus, { id }),
    method: HttpMethods.patch,
    body: { is_active },
  }),
  invalidatesTags: [ApiTagTypes.ADMIN_USERS],
});

const getSystemStatsQuery = () => ({
  query: () => ({ url: AdminUrls.stats }),
  transformResponse: AdminTransformer.transformStats,
  providesTags: [ApiTagTypes.ADMIN_STATS],
});

const getQuotaRequestsQuery = () => ({
  query: ({ pageParam }) => ({ url: AdminUrls.quotaRequests, params: { pg: pageParam } }),
  transformResponse: transformPage,
  infiniteQueryOptions: PagingUtils.infiniteQueryOptions,
  providesTags: [ApiTagTypes.ADMIN_QUOTA_REQUESTS],
});

const approveQuotaMutation = () => ({
  query: ({ id }) => ({
    url: UrlUtils.format(AdminUrls.quotaRequest, { id }),
    method: HttpMethods.patch,
    body: { status: "APPROVED" },
  }),
  invalidatesTags: [
    ApiTagTypes.ADMIN_QUOTA_REQUESTS,
    ApiTagTypes.ADMIN_USERS,
    ApiTagTypes.ADMIN_STATS,
    ApiTagTypes.QUOTA,
  ],
});

const rejectQuotaMutation = () => ({
  query: ({ id }) => ({
    url: UrlUtils.format(AdminUrls.quotaRequest, { id }),
    method: HttpMethods.patch,
    body: { status: "REJECTED" },
  }),
  invalidatesTags: [ApiTagTypes.ADMIN_QUOTA_REQUESTS, ApiTagTypes.ADMIN_USERS, ApiTagTypes.ADMIN_STATS],
});

const runStorageReanalysisMutation = () => ({
  query: (body) => ({
    url: AdminUrls.storageReanalysis,
    method: HttpMethods.post,
    body,
  }),
  invalidatesTags: [ApiTagTypes.ADMIN_USERS, ApiTagTypes.ADMIN_STATS],
});

// ---------------------------------------------------------------------------
// Inject Endpoints
// ---------------------------------------------------------------------------

export const adminApi = api.injectEndpoints({
  endpoints: (builder) => ({
    getUsers: builder.infiniteQuery(getUsersQuery()),
    updateUserQuota: builder.mutation(updateUserQuotaMutation()),
    updateUserStatus: builder.mutation(updateUserStatusMutation()),
    getSystemStats: builder.query(getSystemStatsQuery()),
    getQuotaRequests: builder.infiniteQuery(getQuotaRequestsQuery()),
    approveQuota: builder.mutation(approveQuotaMutation()),
    rejectQuota: builder.mutation(rejectQuotaMutation()),
    runStorageReanalysis: builder.mutation(runStorageReanalysisMutation()),
  }),
  overrideExisting: false,
});

export const {
  useGetUsersInfiniteQuery,
  useUpdateUserQuotaMutation,
  useUpdateUserStatusMutation,
  useGetSystemStatsQuery,
  useGetQuotaRequestsInfiniteQuery,
  useApproveQuotaMutation,
  useRejectQuotaMutation,
  useRunStorageReanalysisMutation,
} = adminApi;
