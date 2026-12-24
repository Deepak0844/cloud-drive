import { createSlice } from "@reduxjs/toolkit";

// Actions
import { resetAuth } from "@redux-slices/authSlice";

const initialState = { notification: null };

const liveAlertSlice = createSlice({
  name: "liveAlert",
  initialState,
  reducers: {
    showLiveAlert: (state, action) => {
      state.notification = action.payload;
    },
    hideLiveAlert: () => initialState,
  },
  extraReducers: (builder) => {
    builder.addCase(resetAuth, () => initialState);
  },
});

export const { showLiveAlert, hideLiveAlert } = liveAlertSlice.actions;
export default liveAlertSlice.reducer;
