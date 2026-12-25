import { useEffect } from "react";
import NetInfo from "@react-native-community/netinfo";
import { useDispatch } from "react-redux";

// Actions
import { setIsOnline } from "@redux-slices/offlineSlice";

// RTK Query API
import { api } from "@rtkQuery/api";

// Service
import syncService from "@services/sync/syncService";
import socketClient from "@services/socketClient";

export function useNetworkStatus() {
  const dispatch = useDispatch();

  useEffect(() => {
    let wasOnline = true;
    const unsubscribe = NetInfo.addEventListener((state) => {
      const online = state.isConnected && state.isInternetReachable !== false;
      dispatch(setIsOnline(online));
      // Loads what is on the screen again, see refetchOnReconnect
      if (online && !wasOnline) dispatch(api.internalActions.onOnline());
      wasOnline = online;
      if (online) {
        syncService.drainUploadQueue();
        socketClient.reconnect();
      }
    });
    return unsubscribe;
  }, [dispatch]);
}
