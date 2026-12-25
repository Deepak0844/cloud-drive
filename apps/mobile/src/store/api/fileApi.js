// Shared API instance
import { api } from "@rtkQuery/api";

// Utils
import { PagingUtils, UrlUtils } from "@shared-utils/utils";

// Constants
import { FileUrls } from "@constants/serviceUrls";
import { HttpMethods } from "@constants/httpConstants";
import { ApiTagTypes } from "@constants/generalConstants";

// Transformer
import FileTransformer from "./fileTransformer";

// Db
import { savePagesOffline } from "./offlineCache";

// ---------------------------------------------------------------------------
// Endpoint Definitions
// ---------------------------------------------------------------------------

// Lets touchFile reload the recent list alone, not every list of files
const RECENT_TAG = { type: ApiTagTypes.FILES, id: "RECENT" };

const getFilesQuery = () => ({
  query: ({ queryArg, pageParam }) => ({ url: FileUrls.list, params: { ...queryArg, pg: pageParam } }),
  transformResponse: FileTransformer.transformFileList,
  infiniteQueryOptions: PagingUtils.infiniteQueryOptions,
  providesTags: [ApiTagTypes.FILES],
  onQueryStarted: savePagesOffline(),
});

const getRecentFilesQuery = () => ({
  query: ({ queryArg, pageParam }) => ({ url: FileUrls.recent, params: { ...queryArg, pg: pageParam } }),
  transformResponse: FileTransformer.transformFileList,
  infiniteQueryOptions: PagingUtils.infiniteQueryOptions,
  providesTags: [ApiTagTypes.FILES, RECENT_TAG],
  onQueryStarted: savePagesOffline(),
});

const deleteFileMutation = () => ({
  query: ({ id }) => ({
    url: UrlUtils.format(FileUrls.delete, { id }),
    method: HttpMethods.delete,
  }),
  invalidatesTags: [ApiTagTypes.FILES, ApiTagTypes.FOLDERS, ApiTagTypes.TRASH, ApiTagTypes.QUOTA],
});

const renameFileMutation = () => ({
  query: ({ id, name }) => ({
    url: UrlUtils.format(FileUrls.rename, { id }),
    method: HttpMethods.patch,
    body: { name },
  }),
  transformResponse: FileTransformer.transformFile,
  invalidatesTags: [ApiTagTypes.FILES, ApiTagTypes.FOLDERS],
});

const toggleFileFavoriteMutation = () => ({
  query: ({ id }) => ({
    url: UrlUtils.format(FileUrls.toggleFavorite, { id }),
    method: HttpMethods.patch,
  }),
  invalidatesTags: [ApiTagTypes.FILES, ApiTagTypes.FOLDERS, ApiTagTypes.FAVORITES],
});

const moveFileMutation = () => ({
  query: ({ id, folderId }) => ({
    url: UrlUtils.format(FileUrls.move, { id }),
    method: HttpMethods.post,
    body: { folderId },
  }),
  invalidatesTags: [ApiTagTypes.FILES, ApiTagTypes.FOLDERS],
});

const copyFileMutation = () => ({
  query: ({ id, folderId }) => ({
    url: UrlUtils.format(FileUrls.copy, { id }),
    method: HttpMethods.post,
    body: { folderId },
    suppressGlobalError: true,
  }),
  invalidatesTags: [ApiTagTypes.FILES, ApiTagTypes.FOLDERS, ApiTagTypes.QUOTA],
});

// Sends the full list: the server replaces the tags
const updateFileTagsMutation = () => ({
  query: ({ id, tags }) => ({
    url: UrlUtils.format(FileUrls.tags, { id }),
    method: HttpMethods.patch,
    body: { tags },
    suppressGlobalError: true,
  }),
  transformResponse: FileTransformer.transformFile,
  invalidatesTags: [ApiTagTypes.FILES, ApiTagTypes.FOLDERS, ApiTagTypes.TRASH],
});

const touchFileMutation = () => ({
  query: ({ id }) => ({
    url: UrlUtils.format(FileUrls.touch, { id }),
    method: HttpMethods.post,
    suppressGlobalError: true, // a file that opened needs no message about the recent list
  }),
  invalidatesTags: [RECENT_TAG],
});

const getPlaybackInfoQuery = () => ({
  query: ({ id }) => ({ url: UrlUtils.format(FileUrls.playbackInfo, { id }), suppressGlobalError: true }),
  transformResponse: (response) => response.data,
  keepUnusedDataFor: 300, // seconds; it rarely changes
});

// ---------------------------------------------------------------------------
// Inject Endpoints
// ---------------------------------------------------------------------------

export const fileApi = api.injectEndpoints({
  endpoints: (builder) => ({
    getFiles: builder.infiniteQuery(getFilesQuery()),
    getRecentFiles: builder.infiniteQuery(getRecentFilesQuery()),
    deleteFile: builder.mutation(deleteFileMutation()),
    renameFile: builder.mutation(renameFileMutation()),
    toggleFileFavorite: builder.mutation(toggleFileFavoriteMutation()),
    moveFile: builder.mutation(moveFileMutation()),
    copyFile: builder.mutation(copyFileMutation()),
    updateFileTags: builder.mutation(updateFileTagsMutation()),
    touchFile: builder.mutation(touchFileMutation()),
    getPlaybackInfo: builder.query(getPlaybackInfoQuery()),
  }),
  overrideExisting: false,
});

export const {
  useGetFilesInfiniteQuery,
  useGetRecentFilesInfiniteQuery,
  useDeleteFileMutation,
  useRenameFileMutation,
  useToggleFileFavoriteMutation,
  useMoveFileMutation,
  useCopyFileMutation,
  useUpdateFileTagsMutation,
  useTouchFileMutation,
  useGetPlaybackInfoQuery,
} = fileApi;
