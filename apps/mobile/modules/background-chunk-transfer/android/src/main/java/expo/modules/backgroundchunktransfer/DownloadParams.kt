package expo.modules.backgroundchunktransfer

import java.io.File

/** Where a download comes from and goes to. */
internal class DownloadParams(row: TransferRow) {
  val url = row.url
  val destUri = row.dest
  val destFile = localFile(row.dest)

  /** The length of this file is the resume position, there is no separate bookkeeping. */
  val partFile = File("${destFile.path}.part")
}
