import { createSlice } from "@reduxjs/toolkit";

const initialState = {
  enabled: false,
  wifiOnly: true,
  chargingOnly: false,
  lastBackupTimestamp: null,
};

const photoBackupSlice = createSlice({
  name: "photoBackup",
  initialState,
  reducers: {
    setBackupEnabled: (state, { payload }) => {
      state.enabled = payload;
    },
    setWifiOnly: (state, { payload }) => {
      state.wifiOnly = payload;
    },
    setChargingOnly: (state, { payload }) => {
      state.chargingOnly = payload;
    },
    setLastBackupTimestamp: (state, { payload }) => {
      state.lastBackupTimestamp = payload;
    },
    resetPhotoBackup: () => initialState,
  },
});

export const { setBackupEnabled, setWifiOnly, setChargingOnly, setLastBackupTimestamp, resetPhotoBackup } =
  photoBackupSlice.actions;

export default photoBackupSlice.reducer;
