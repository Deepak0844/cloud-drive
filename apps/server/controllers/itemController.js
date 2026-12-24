// Utils
import ResponseUtils from "#utils/responseUtils.js";
import DbUtils from "#utils/dbUtils.js";
import { toClientError } from "#utils/errorUtils.js";
import logger from "#utils/logger.js";

// Services
import SocketService from "#services/socketService.js";

// Constants
import { SocketEvents } from "#constants/generalConstants.js";
import { BulkActions, HttpStatus } from "@shared-constants/constants";

// Middleware
import asyncHandler from "#middlewares/asyncHandler.js";

/**
 * @desc    Handle bulk operations (delete, restore, permanent delete, move, copy)
 * @route   POST /api/v1/items/bulk-operation
 * @access  Private
 */
export const handleBulkOperation = asyncHandler(async (req, res) => {
  const { action, items, destination_folder_id } = req.body;

  const results = {
    success: [],
    errors: [],
  };

  // Run all item operations in parallel; use allSettled so a single failure
  // doesn't abort the entire batch — partial success is recorded per item.
  const settled = await Promise.allSettled(
    items.map(async ({ id, type }) => {
      if (action === BulkActions.DELETE) {
        await DbUtils.softDeleteRecursive(type, id, req.user.id, true);
      } else if (action === BulkActions.RESTORE) {
        await DbUtils.restoreRecursive(type, id, req.user.id);
      } else if (action === BulkActions.PERMANENT_DELETE) {
        await DbUtils.permanentDeleteRecursive(type, id, req.user.id);
      } else if (action === BulkActions.MOVE) {
        await DbUtils.moveItem(type, id, destination_folder_id, req.user.id);
      } else if (action === BulkActions.COPY) {
        await DbUtils.copyRecursive(type, id, destination_folder_id, req.user.id);
      }
      return id;
    })
  );

  settled.forEach((outcome, idx) => {
    if (outcome.status === "fulfilled") {
      results.success.push(outcome.value);
    } else {
      const { reason } = outcome;
      const { id } = items[idx];
      const { status, message } = toClientError(reason);
      if (status >= HttpStatus.INTERNAL_SERVER_ERROR) {
        logger.error(`[Bulk ${action}] Failed for item ${id}:`, reason);
      }
      results.errors.push({ id, error: message });
    }
  });

  // Emit socket event for real-time updates
  SocketService.emitToUser(String(req.user.id), SocketEvents.ITEM_BULK_CHANGE, {
    action,
    items,
    destination_folder_id,
  });

  return ResponseUtils.success(res, results);
});
