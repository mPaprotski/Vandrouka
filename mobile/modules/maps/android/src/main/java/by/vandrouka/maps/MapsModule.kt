package by.vandrouka.maps

import android.content.res.AssetManager
import android.util.Base64
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.DataInputStream
import java.util.zip.GZIPInputStream

class MapsModule : Module() {
  private val archive by lazy { Archive(requireNotNull(appContext.reactContext).assets, "belarus.vtiles") }
  private val details by lazy { Archive(requireNotNull(appContext.reactContext).assets, "details.vtiles") }

  override fun definition() = ModuleDefinition {
    Name("VandroukaMaps")
    AsyncFunction("tile") { z: Int, x: Int, y: Int ->
      require(z in 5..13 && x in 0 until (1 shl z) && y in 0 until (1 shl z))
      (if (z == 13) details else archive).read(z, x, y)
    }
    Constant("isMapTest") { appContext.reactContext?.packageName == "by.vandrouka.app.maptest" }
    registerProvider()
  }
}

private class Archive(private val assets: AssetManager, private val file: String) {
  private val offsets = assets.open(file).use { stream ->
    val input = DataInputStream(stream.buffered())
    buildMap {
      repeat(input.readInt()) {
        put(input.readInt(), input.readInt() to input.readInt())
      }
    }
  }

  fun read(z: Int, x: Int, y: Int): String {
    if (android.util.Log.isLoggable("VandroukaTiles", android.util.Log.DEBUG))
      android.util.Log.d("VandroukaTiles", "Reading offline tile at zoom $z")
    val (offset, size) = offsets[(z shl 26) + (x shl 13) + y] ?: return ""
    return assets.open(file, AssetManager.ACCESS_RANDOM).use { stream ->
      var left = offset.toLong()
      while (left > 0) {
        val n = stream.skip(left)
        check(n > 0)
        left -= n
      }
      val data = ByteArray(size)
      DataInputStream(stream).readFully(data)
      GZIPInputStream(data.inputStream()).use { Base64.encodeToString(it.readBytes(), Base64.NO_WRAP) }
    }
  }
}
