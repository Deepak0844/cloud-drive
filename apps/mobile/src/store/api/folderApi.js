// Shared API instance
import { api } from "@rtkQuery/api";

// Utils
import { PagingUtils, UrlUtils } from "@shared-utils/utils";

// Constants
import { FolderUrls } from "@constants/serviceUrls";
import { HttpMethods } from "@constants/httpConstants";
import { ApiTagTypes } from "@constants/generalConstants";

// Transformer
import FolderTransformer from "./folderTransformer";

// Db
import { savePagesOffline } from "./offlineCache";

// ---------------------------------------------------------------------------
// Endpoint Definitions
// ---------------------------------------------------------------------------

const getFolderContentsQuery = () => ({
  query: ({ queryArg: { id, ...params }, pageParam }) => ({
    url: id === "root" ? FolderUrls.rootContents : UrlUtils.format(FolderUrls.contents, { id }),
    params: { ...params, pg: pageParam },
  }),
  transformResponse: FolderTransformer.transformFolderContents,
  infiniteQueryOptions: PagingUtils.infiniteQueryOptions,
  providesTags: [ApiTagTypes.FOLDERS, ApiTagTypes.FILES],
  onQueryStarted: savePagesOffline(),
});

// Without parentId, search or isFavorite the server returns the top-level folders only
const getFoldersQuery = () => ({
  query: (params) => ({ url: FolderUrls.list, params }),
  transformResponse: FolderTransformer.transformFolderList,
  providesTags: [ApiTagTypes.FOLDERS],
});

const getFolderDetailsQuery = () => ({
  query: ({ id }) => ({ url: UrlUtils.format(FolderUrls.details, { id }) }),
  transformResponse: FolderTransformer.transformFolderDetails,
  providesTags: [ApiTagTypes.FOLDERS],
});

const createFolderMutation = () => ({
  query: (body) => ({
    url: FolderUrls.create,
    method: HttpMethods.post,
    body,
  }),
  transformResponse: (response) => response.data,
  invalidatesTags: [ApiTagTypes.FOLDERS],
});

const renameFolderMutation = () => ({
  query: ({ id, name }) => ({
    url: UrlUtils.format(FolderUrls.rename, { id }),
    method: HttpMethods.patch,
    body: { name },
  }),
  invalidatesTags: [ApiTagTypes.FOLDERS],
});

const deleteFolderMutation = () => ({
  query: ({ id }) => ({
    url: UrlUtils.format(FolderUrls.delete, { id }),
    method: HttpMethods.delete,
  }),
  invalidatesTags: [ApiTagTypes.FOLDERS, ApiTagTypes.FILES, ApiTagTypes.TRASH, ApiTagTypes.QUOTA],
});

const moveFolderMutation = () => ({
  query: ({ id, parentId }) => ({
    url: UrlUtils.format(FolderUrls.move, { id }),
    method: HttpMethods.post,
    body: { parentId },
  }),
  invalidatesTags: [ApiTagTypes.FOLDERS],
});

const copyFolderMutation = () => ({
  query: ({ id, parentId }) => ({
    url: UrlUtils.format(FolderUrls.copy, { id }),
    method: HttpMethods.post,
    body: { parentId },
    suppressGlobalError: true,
  }),
  invalidatesTags: [ApiTagTypes.FOLDERS, ApiTagTypes.QUOTA],
});

const toggleFolderFavoriteMutation = () => ({
  query: ({ id }) => ({
    url: UrlUtils.format(FolderUrls.toggleFavorite, { id }),
    method: HttpMethods.patch,
  }),
  invalidatesTags: [ApiTagTypes.FOLDERS],
});

// Sends the full list: the server replaces the tags
const updateFolderTagsMutation = () => ({
  query: ({ id, tags }) => ({
    url: UrlUtils.format(FolderUrls.tags, { id }),
    method: HttpMethods.patch,
    body: { tags },
    suppressGlobalError: true,
  }),
  transformResponse: FolderTransformer.transformFolderDetails,
  invalidatesTags: [ApiTagTypes.FOLDERS, ApiTagTypes.TRASH],
});

// ---------------------------------------------------------------------------
// Inject Endpoints
// ---------------------------------------------------------------------------

export const folderApi = api.injectEndpoints({
  endpoints: (builder) => ({
    getFolderContents: builder.infiniteQuery(getFolderContentsQuery()),
    getFolders: builder.query(getFoldersQuery()),
    getFolderDetails: builder.query(getFolderDetailsQuery()),
    createFolder: builder.mutation(createFolderMutation()),
    renameFolder: builder.mutation(renameFolderMutation()),
    deleteFolder: builder.mutation(deleteFolderMutation()),
    moveFolder: builder.mutation(moveFolderMutation()),
    copyFolder: builder.mutation(copyFolderMutation()),
    toggleFolderFavorite: builder.mutation(toggleFolderFavoriteMutation()),
    updateFolderTags: builder.mutation(updateFolderTagsMutation()),
  }),
  overrideExisting: false,
});

export const {
  useGetFolderContentsInfiniteQuery,
  useGetFoldersQuery,
  useGetFolderDetailsQuery,
  useCreateFolderMutation,
  useRenameFolderMutation,
  useDeleteFolderMutation,
  useMoveFolderMutation,
  useCopyFolderMutation,
  useToggleFolderFavoriteMutation,
  useUpdateFolderTagsMutation,
} = folderApi;
