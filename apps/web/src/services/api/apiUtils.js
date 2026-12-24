/**
 * API Utilities for parameter serialization and RTK Query cache tagging.
 */

// Constants
import { TagIds } from "@constants/apiTags";

function convertFalseToString(params, key) {
  if (params[key] === false) {
    params[key] = "false";
  }
}

function convertStringToFalse(params, key) {
  if (params[key] === "false") {
    params[key] = false;
  }
}

function serializeParams(params) {
  if (!params) return "";

  let options = "";
  for (const key in params) {
    convertFalseToString(params, key);
    if ((typeof params[key] !== "object" || params[key] === null) && params[key] !== undefined) {
      if (params[key] === null) {
        options += `${key}=null&`;
      } else {
        convertStringToFalse(params, key);
        options += `${key}=${params[key]}&`;
      }
    } else if (typeof params[key] === "object" && params[key] && params[key].length) {
      params[key].forEach((el) => (options += `${key}=${el}&`));
    }
  }
  return options ? options.slice(0, -1) : options;
}

/**
 * Generates tags for queries that return a single entity or mutations that affect a single entity.
 */
function entityTags(type) {
  return (_result, _error, args) => {
    if (!args) return [];

    const id =
      args.mediaId ?? // common case
      args.id ?? // fallback
      null;

    if (!id) return [];

    return [{ type, id }];
  };
}

/**
 * Generates simple list tags (useful for mutations that invalidate all items of a type).
 * Can be used with custom IDs for specific lists (e.g. TagIds.RECENT, TagIds.CONTENTS).
 */
function listTags(type, id = TagIds.LIST) {
  return [{ type, id }];
}

const ApiUtils = {
  entityTags,
  listTags,
  serializeParams,
};

export default ApiUtils;
