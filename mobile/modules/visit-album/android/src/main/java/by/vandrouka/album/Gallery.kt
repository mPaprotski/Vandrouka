package by.vandrouka.album

import android.content.ContentUris
import android.content.ContentValues
import android.content.Context
import android.media.MediaScannerConnection
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import java.io.File

internal fun publishPhoto(context: Context, source: File) {
  val name = "Vandrouka-${source.name}"
  val mime = if (source.extension == "png") "image/png" else "image/jpeg"
  if (Build.VERSION.SDK_INT < 29) {
    @Suppress("DEPRECATION")
    val folder = File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES), "Vandrouka")
    check(folder.isDirectory || folder.mkdirs())
    val target = File(folder, name)
    if (!target.exists()) {
      val partial = File(folder, ".$name.part")
      source.copyTo(partial, overwrite = true)
      check(partial.renameTo(target))
    }
    MediaScannerConnection.scanFile(context, arrayOf(target.path), arrayOf(mime), null)
    return
  }

  val resolver = context.contentResolver
  val images = MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
  val path = "${Environment.DIRECTORY_PICTURES}/Vandrouka/"
  // A crash may leave either an unpublished row or a complete publication with no local receipt.
  @Suppress("DEPRECATION")
  val searchable = MediaStore.setIncludePending(images)
  var pending: Uri? = null
  resolver.query(searchable, arrayOf(MediaStore.MediaColumns._ID, MediaStore.MediaColumns.IS_PENDING),
    "${MediaStore.MediaColumns.DISPLAY_NAME}=? AND ${MediaStore.MediaColumns.RELATIVE_PATH}=?",
    arrayOf(name, path), null)?.use { cursor ->
    if (cursor.moveToFirst()) {
      if (cursor.getInt(1) == 0) return
      pending = ContentUris.withAppendedId(images, cursor.getLong(0))
    }
  }
  val row = pending ?: checkNotNull(resolver.insert(images, ContentValues().apply {
    put(MediaStore.MediaColumns.DISPLAY_NAME, name)
    put(MediaStore.MediaColumns.MIME_TYPE, mime)
    put(MediaStore.MediaColumns.RELATIVE_PATH, path)
    put(MediaStore.MediaColumns.IS_PENDING, 1)
  }))
  checkNotNull(resolver.openOutputStream(row, "wt")).use { out ->
    source.inputStream().use { input -> check(input.copyTo(out) == source.length()) }
  }
  check(resolver.update(row, ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) }, null, null) == 1)
}
