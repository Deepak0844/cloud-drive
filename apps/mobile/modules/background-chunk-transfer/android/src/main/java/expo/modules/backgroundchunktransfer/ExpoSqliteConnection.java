package expo.modules.backgroundchunktransfer;

import android.database.SQLException;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Objects;

import expo.modules.sqlite.NativeDatabaseBinding;
import expo.modules.sqlite.NativeStatementBinding;


/**
 * A connection made with the SQLite copy inside expo-sqlite, the one JavaScript uses. Android's own SQLiteDatabase
 * is a second copy, and two copies in one process do not see each other's file locks: writes get lost and the file
 * can be damaged (https://www.sqlite.org/howtocorrupt.html, section 2.2.1).
 *
 * <p>
 * In Java because the binding is internal in Kotlin. An update of expo-sqlite can change it, which then fails to
 * compile here.
 */
final class ExpoSqliteConnection implements AutoCloseable {

    // Fields
    private final NativeDatabaseBinding database = new NativeDatabaseBinding();


    // Constructors
    // ------------------------------------------------------------------------

    ExpoSqliteConnection(final String path, final int busyTimeoutMs) {
        // Sanity checks
        Objects.requireNonNull(path, "#ExpoSqliteConnection :: path must not be null");

        final int result = this.database.sqlite3_open(path);
        if (result != NativeDatabaseBinding.SQLITE_OK) {
            this.close();
            throw new SQLException("#ExpoSqliteConnection :: cannot open the database - " + result);
        }
        this.query("PRAGMA busy_timeout = " + busyTimeoutMs, Collections.emptyList());
    }


    // Methods
    // ------------------------------------------------------------------------

    /** Runs one statement and returns its rows. The values are Long, Double, String or null. */
    List<List<Object>> query(final String sql, final List<?> args) {
        // Sanity checks
        Objects.requireNonNull(sql, "#query :: sql must not be null");
        Objects.requireNonNull(args, "#query :: args must not be null");

        try (NativeStatementBinding statement = new NativeStatementBinding()) {
            if (this.database.sqlite3_prepare_v2(sql, statement) != NativeDatabaseBinding.SQLITE_OK) {
                throw this.failure(sql);
            }
            try {
                return this.readRows(statement, sql, args);
            } finally {
                statement.sqlite3_finalize();
            }
        }
    }

    /** Runs one statement and returns how many rows it changed. */
    int update(final String sql, final List<?> args) {
        this.query(sql, args);
        return this.database.sqlite3_changes();
    }

    private List<List<Object>> readRows(final NativeStatementBinding statement, final String sql, final List<?> args) {
        for (int index = 0; index < args.size(); index++) {
            if (statement.bindStatementParam(index + 1, args.get(index)) != NativeDatabaseBinding.SQLITE_OK) {
                throw this.failure(sql);
            }
        }

        final List<List<Object>> rows = new ArrayList<>();
        int result = statement.sqlite3_step();
        while (result == NativeDatabaseBinding.SQLITE_ROW) {
            rows.add(statement.getColumnValues());
            result = statement.sqlite3_step();
        }
        if (result != NativeDatabaseBinding.SQLITE_DONE) {
            throw this.failure(sql);
        }
        return rows;
    }

    private SQLException failure(final String sql) {
        return new SQLException("#query :: " + this.database.convertSqlLiteErrorToString() + " - " + sql);
    }


    // AutoCloseable
    // ------------------------------------------------------------------------

    @Override
    public void close() {
        this.database.sqlite3_close();
        this.database.close();
    }

}
