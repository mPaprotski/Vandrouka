package by.vandrouka.album

import android.content.Context
import android.net.Uri
import android.util.Base64
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.io.InputStream
import java.security.MessageDigest
import java.util.UUID

class VisitAlbumModule : Module() {
  private val context: Context get() = requireNotNull(appContext.reactContext)
  private fun directory(scope: String): File {
    val digest = MessageDigest.getInstance("SHA-256").digest(scope.toByteArray()).joinToString("") { "%02x".format(it) }
    return File(context.filesDir, "visit-album/$digest")
  }
  private fun prefs(dir: File) = context.getSharedPreferences("visit-album-${dir.name}", Context.MODE_PRIVATE)
  private fun images(dir: File) = dir.listFiles()?.filter { it.isFile && it.extension in setOf("jpg", "png") }.orEmpty()
  private fun photo(dir: File, uri: String): File {
    val file = File(requireNotNull(Uri.parse(uri).path)).canonicalFile
    require(file.parentFile == dir.canonicalFile && file.isFile)
    return file
  }
  private fun entry(dir: File, file: File): Map<String, Any> {
    val settings = prefs(dir)
    return mapOf("uri" to Uri.fromFile(file).toString(), "name" to settings.getString("label-${file.name}", "").orEmpty(),
      "created" to file.lastModified(), "exported" to settings.getBoolean("export-${file.name}", false))
  }
  private fun store(dir: File, file: File, input: InputStream, expected: Long) {
    input.use { stream ->
      check(dir.isDirectory || dir.mkdirs())
      val partial = File(dir, "${file.name}.part")
      try {
        partial.outputStream().use { out ->
          check(stream.copyTo(out) == expected && expected > 0)
          out.fd.sync()
        }
        check(partial.renameTo(file))
      } finally { partial.delete() }
    }
  }
  override fun definition() = ModuleDefinition {
    Name("VisitAlbum")
    AsyncFunction("saveCamera") { scope: String, uri: String, label: String ->
      val dir = directory(scope)
      val source = File(requireNotNull(Uri.parse(uri).path)).canonicalFile
      require(source.path.startsWith(context.cacheDir.canonicalPath + File.separator))
      val file = File(dir, "${UUID.randomUUID()}.jpg")
      store(dir, file, source.inputStream(), source.length())
      check(prefs(dir).edit().putString("label-${file.name}", label).commit())
      Uri.fromFile(file).toString()
    }
    AsyncFunction("link") { scope: String, uri: String, remote: String, label: String ->
      val dir = directory(scope)
      // Older pending captures still reference a cache file after an app update.
      if (File(requireNotNull(Uri.parse(uri).path)).parentFile == dir) {
        val file = photo(dir, uri)
        val edit = prefs(dir).edit().putString("remote-$remote", file.name)
        if (label.isNotBlank()) edit.putString("label-${file.name}", label)
        check(edit.commit())
      }
    }
    AsyncFunction("find") { scope: String, remote: String ->
      val dir = directory(scope)
      prefs(dir).getString("remote-$remote", null)?.let { File(dir, it) }?.takeIf { it.isFile }?.let { Uri.fromFile(it).toString() }
    }
    AsyncFunction("importPhoto") { scope: String, remote: String, data: String, label: String ->
      val dir = directory(scope)
      val id = UUID.fromString(remote)
      val extension = when {
        data.startsWith("data:image/jpeg;base64,") -> "jpg"
        data.startsWith("data:image/png;base64,") -> "png"
        else -> error("Unsupported image")
      }
      val file = File(dir, "$id.$extension")
      if (!file.exists()) {
        val bytes = Base64.decode(data.substringAfter(','), Base64.DEFAULT)
        require(bytes.size in 1..10*1024*1024)
        store(dir, file, bytes.inputStream(), bytes.size.toLong())
      }
      check(prefs(dir).edit().putString("remote-$remote", file.name).putString("label-${file.name}", label).commit())
      Uri.fromFile(file).toString()
    }
    AsyncFunction("list") { scope: String ->
      val dir = directory(scope)
      images(dir).sortedByDescending { it.lastModified() }.map { entry(dir, it) }
    }
    AsyncFunction("exportPhoto") { scope: String, uri: String ->
      val dir = directory(scope)
      val file = photo(dir, uri)
      val settings = prefs(dir)
      if (!settings.getBoolean("export-${file.name}", false)) {
        publishPhoto(context, file)
        check(settings.edit().putBoolean("export-${file.name}", true).commit())
      }
    }
    AsyncFunction("removePhoto") { scope: String, remote: String ->
      val dir = directory(scope)
      val settings = prefs(dir)
      settings.getString("remote-$remote", null)?.let { name ->
        val file = File(dir, name)
        check(!file.exists() || file.delete())
        check(settings.edit().remove("remote-$remote").remove("label-$name").remove("export-$name").commit())
      }
    }
    AsyncFunction("clear") { scope: String ->
      val dir = directory(scope)
      check(!dir.exists() || dir.deleteRecursively())
      check(prefs(dir).edit().clear().commit())
    }
  }
}
