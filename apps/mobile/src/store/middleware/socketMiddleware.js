import socketClient from "@services/socketClient";
import { api } from "@rtkQuery/api";

// Utils
import { ThrottleUtils } from "@shared-utils/utils";

// Constants
import { ApiTagTypes } from "@constants/generalConstants";
import { TIMEOUTS } from "@shared-constants";

// Actions
import { setAuthenticated, resetAuth } from "@redux-slices/authSlice";
import { showLiveAlert } from "@redux-slices/liveAlertSlice";

// Server socket event → RTK Query tags to invalidate (names match SocketEvents
// in the server's constants/generalConstants.js).
const EVENT_TAG_MAP = {
  FILE_CHANGE: [ApiTagTypes.FILES, ApiTagTypes.FOLDERS, ApiTagTypes.QUOTA],
  FOLDER_CHANGE: [ApiTagTypes.FOLDERS, ApiTagTypes.FILES],
  ITEM_BULK_CHANGE: [ApiTagTypes.FILES, ApiTagTypes.FOLDERS, ApiTagTypes.TRASH, ApiTagTypes.QUOTA],
  QUOTA_UPDATE: [ApiTagTypes.QUOTA],
};

// Rare events, shown at once
const IMMEDIATE_EVENT_TAG_MAP = {
  notification: [ApiTagTypes.NOTIFICATIONS],
  QUOTA_REQUEST: [ApiTagTypes.ADMIN_QUOTA_REQUESTS, ApiTagTypes.ADMIN_STATS],
};

let _bound = false;

function connectAndBind(store) {
  if (_bound) return;
  _bound = true;
  socketClient.connect();
  const invalidate = (tags) => store.dispatch(api.util.invalidateTags(tags));
  // A photo backup causes an event per file, and each one reloads every loaded page
  const invalidateThrottled = ThrottleUtils.batchCalls(invalidate, TIMEOUTS.LIVE_REFRESH_MS);
  Object.entries(EVENT_TAG_MAP).forEach(([event, tags]) => {
    socketClient.on(event, () => invalidateThrottled(tags));
  });
  Object.entries(IMMEDIATE_EVENT_TAG_MAP).forEach(([event, tags]) => {
    socketClient.on(event, () => invalidate(tags));
  });
  socketClient.on("notification", (notification) => {
    // Quota events arrive a second time as a copy that is not in the list and has no _id
    if (notification?._id) store.dispatch(showLiveAlert(notification));
  });
}

function teardown() {
  _bound = false;
  socketClient.disconnect();
  socketClient.clearListeners();
}

export const socketMiddleware = (store) => (next) => (action) => {
  const result = next(action);

  if (setAuthenticated.match(action)) {
    if (action.payload) {
      connectAndBind(store);
    } else {
      teardown();
    }
  } else if (resetAuth.match(action)) {
    teardown();
  }

  return result;
};
