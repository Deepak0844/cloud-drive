import { configureStore } from "@reduxjs/toolkit";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { TagTypes } from "@constants/apiTags";
import api from "@services/api/api";
import { fileApi } from "@services/api/fileApi";
import { folderApi } from "@services/api/folderApi";
import { trashApi } from "@services/api/trashApi";

import { PagingUtils } from "@shared-utils/utils";

import { startApiServer } from "./apiServer";

const PAGE_SIZE = 20;
const makeItems = (prefix, count) =>
  Array.from({ length: count }, (_, i) => ({ _id: `${prefix}${i}`, name: `${prefix}${i}` }));
const ids = (items) => items.map((item) => item.id);

describe("Paged lists", () => {
  let store;
  let server;
  let files;
  let folders;

  // Answers like the real API: folder contents page folders and files together, trash repeats folders
  function respond({ path, params }) {
    const page = Number(params.get("pg") ?? 1);
    const slice = (items) => items.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
    const pagination = (total) => ({ total, page, hasNext: page * PAGE_SIZE < total });

    if (path.endsWith("/trash")) {
      return { data: { folders, files: slice(files) }, pagination: pagination(files.length) };
    }
    if (path.endsWith("/contents")) {
      const items = slice([...folders, ...files]);
      const data = { folders: items.filter((i) => folders.includes(i)), files: items.filter((i) => files.includes(i)) };
      return { data, pagination: pagination(folders.length + files.length) };
    }
    return { data: slice(files), pagination: pagination(files.length) };
  }

  beforeEach(async () => {
    files = makeItems("file", 45);
    folders = makeItems("folder", 3);
    server = await startApiServer(respond);
    store = configureStore({
      reducer: { [api.reducerPath]: api.reducer },
      middleware: (getDefault) => getDefault().concat(api.middleware),
    });
  });

  afterEach(async () => {
    store.dispatch(api.util.resetApiState());
    await server.close();
  });

  async function loadAll(endpoint, arg) {
    const first = store.dispatch(endpoint.initiate(arg));
    await first;
    const read = () => endpoint.select(arg)(store.getState());
    while (read().hasNextPage) {
      await store.dispatch(endpoint.initiate(arg, { direction: "forward", subscribe: false }));
    }
    return read;
  }

  it("test_getFiles_threePages_returnsEveryFileOnce", async () => {
    const read = await loadAll(fileApi.endpoints.getFiles, { ps: PAGE_SIZE });

    expect(ids(PagingUtils.flattenPages(read().data))).toEqual(files.map((f) => f._id));
    expect(server.requests.map((r) => new URLSearchParams(r.split("?")[1]).get("pg"))).toEqual(["1", "2", "3"]);
  });

  it("test_getFiles_fileDeletedAfterPaging_reloadsEveryPage", async () => {
    const read = await loadAll(fileApi.endpoints.getFiles, { ps: PAGE_SIZE });

    files = files.slice(1);
    store.dispatch(api.util.invalidateTags([TagTypes.FILES]));
    await expect.poll(() => ids(PagingUtils.flattenPages(read().data))).toEqual(files.map((f) => f._id));
  });

  it("test_getFolderContents_foldersThenFiles_pagesBoth", async () => {
    folders = makeItems("folder", 25);
    const read = await loadAll(folderApi.endpoints.getFolderContents, { folderId: "root", ps: PAGE_SIZE });

    expect(ids(PagingUtils.flattenPages(read().data, "folders"))).toHaveLength(25);
    expect(ids(PagingUtils.flattenPages(read().data, "files"))).toHaveLength(45);
  });

  it("test_getTrashItems_foldersRepeatedOnEveryPage_keepsEachOnce", async () => {
    const read = await loadAll(trashApi.endpoints.getTrashItems, { ps: PAGE_SIZE });

    expect(ids(PagingUtils.flattenPages(read().data, "folders"))).toEqual(folders.map((f) => f._id));
    expect(PagingUtils.flattenPages(read().data, "files")).toHaveLength(45);
  });
});
