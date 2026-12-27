package by.vandrouka.maps

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import com.yandex.mapkit.MapKitFactory
import com.yandex.mapkit.geometry.*
import com.yandex.mapkit.map.*
import com.yandex.mapkit.map.Map as YMap
import com.yandex.mapkit.mapview.MapView
import com.yandex.runtime.image.ImageProvider
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.views.ExpoView
import expo.modules.kotlin.viewevent.EventDispatcher
import org.json.JSONObject
import java.lang.ref.WeakReference

class YandexView(context: Context, appContext: AppContext) :
  ExpoView(context, appContext), InputListener, DefaultLifecycleObserver {
  companion object {
    private var initialized = false
    private var active = 0
  }
  override val shouldUseAndroidLayout = true
  private val onMapEvent by EventDispatcher()
  private var view: MapView? = null
  private var owner: LifecycleOwner? = null
  private var started = false
  private var pick = false
  private var follow = true
  private var center = 0
  private var north = 0
  private var lastBearing = 0
  private var zoomSteps = 0
  private var fit = 0
  private var night: Boolean? = null
  private lateinit var colors: JSONObject
  private fun color(name: String) = Color.parseColor(colors.getString(name))
  private var lastPlaces = ""
  private var lastRoute = ""
  private lateinit var pins: ClusterizedPlacemarkCollection
  private lateinit var lines: MapObjectCollection
  private lateinit var gps: MapObjectCollection
  private val icons = mutableMapOf<String, ImageProvider>()
  // MapKit holds weak references. Keep both callbacks alive for this view.
  private val expand = ClusterTapListener { cluster ->
    val map = view?.mapWindow?.map ?: return@ClusterTapListener false
    follow = false
    val camera = map.cameraPosition
    map.move(CameraPosition(cluster.appearance.geometry, (camera.zoom + 2f).coerceAtMost(19f),
      camera.azimuth, camera.tilt))
    true
  }
  private val clusters = ClusterListener { cluster ->
    cluster.appearance.setIcon(icon(cluster.size.toString(), color("location"), 40))
    cluster.addClusterTapListener(WeakReference(expand))
  }
  private val loaded = MapLoadedListener { stats ->
    if (stats.renderObjectCount > 0) onMapEvent(mapOf("type" to "loaded"))
  }
  private val camera = CameraListener { _, position, reason, _ ->
    val degrees = Math.round(position.azimuth) % 360
    if (degrees != lastBearing) {
      lastBearing = degrees
      onMapEvent(mapOf("type" to "bearing", "degrees" to degrees))
    }
    if (reason == CameraUpdateReason.GESTURES) follow = false
  }
  private val tap = MapObjectTapListener { obj, _ ->
    onMapEvent(mapOf("type" to "select", "id" to (obj.userData as Int)))
    true
  }
  override fun onMapTap(map: YMap, point: Point) {
    if (pick) onMapEvent(mapOf("type" to "pick", "lat" to point.latitude, "lon" to point.longitude))
  }
  override fun onMapLongTap(map: YMap, point: Point) = onMapTap(map, point)

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    observe()
  }
  private fun observe() {
    if (!isAttachedToWindow || view == null || owner != null) return
    owner = appContext.currentActivity as? LifecycleOwner
    owner?.lifecycle?.addObserver(this)
  }
  override fun onStart(owner: LifecycleOwner) {
    if (started) return
    if (active++ == 0) MapKitFactory.getInstance().onStart()
    view?.onStart()
    started = true
  }
  override fun onStop(owner: LifecycleOwner) {
    if (!started) return
    view?.onStop()
    if (--active == 0) MapKitFactory.getInstance().onStop()
    started = false
  }
  override fun onDetachedFromWindow() {
    owner?.let { onStop(it); it.lifecycle.removeObserver(this) }
    owner = null
    super.onDetachedFromWindow()
  }

  private fun create(key: String): MapView {
    require(key.isNotBlank())
    if (!initialized) {
      MapKitFactory.setLocale("ru_RU")
      MapKitFactory.setApiKey(key)
      MapKitFactory.initialize(context.applicationContext)
      initialized = true
    }
    val child = MapView(context)
    view = child
    addView(child, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
    val map = child.mapWindow.map
    map.setMapLoadedListener(WeakReference(loaded))
    map.isRotateGesturesEnabled = true
    map.addCameraListener(WeakReference(camera))
    map.addInputListener(WeakReference(this))
    map.move(CameraPosition(Point(53.9045, 27.5615), 12f, 0f, 0f))
    lines = map.mapObjects.addCollection()
    pins = map.mapObjects.addClusterizedPlacemarkCollection(WeakReference(clusters))
    gps = map.mapObjects.addCollection()
    observe()
    return child
  }

  private fun icon(label: String, color: Int, size: Int) =
    icons.getOrPut("$label/$color/$size") {
      val n = (size * resources.displayMetrics.density).toInt()
      val bitmap = Bitmap.createBitmap(n, n, Bitmap.Config.ARGB_8888)
      val canvas = Canvas(bitmap)
      val p = Paint(Paint.ANTI_ALIAS_FLAG)
      p.color = color("surface")
      canvas.drawCircle(n/2f, n/2f, n/2f, p)
      p.color = color
      canvas.drawCircle(n/2f, n/2f, n*.43f, p)
      p.color = color("onAction")
      p.textSize = n * (if (label.length >= 3) .32f else .41f)
      p.textAlign = Paint.Align.CENTER
      canvas.drawText(label, n/2f, n/2f-(p.ascent()+p.descent())/2, p)
      ImageProvider.fromBitmap(bitmap)
    }

  private fun marker(pin: PlacemarkMapObject, point: Point, label: String, color: Int, size: Int) =
    pin.apply {
      geometry = point
      setIcon(icon(label, color, size))
    }

  fun update(raw: String) {
    try {
      render(JSONObject(raw))
    } catch (_: Exception) {
      onMapEvent(mapOf("type" to "error"))
    } catch (_: LinkageError) {
      onMapEvent(mapOf("type" to "error"))
    }
  }

  private fun point(p: JSONObject) = Point(p.getDouble("lat"), p.getDouble("lon"))
  private fun render(data: JSONObject) {
    require(data.optBoolean("consent"))
    val child = view ?: create(data.getString("key"))
    val map = child.mapWindow.map
    val dark = data.getBoolean("dark")
    val themeChanged = night != dark
    if (themeChanged) {
      val theme = data.getJSONObject("theme")
      colors = theme.getJSONObject("colors")
      map.isNightModeEnabled = dark
      check(map.setMapStyle(theme.getJSONArray("style").toString()))
      icons.clear()
      night = dark
    }
    pick = data.getBoolean("pick")
    val places = data.getJSONArray("places")
    val route = data.optJSONObject("route")
    val locationColor = color("location")
    if (themeChanged || places.toString() != lastPlaces) {
      pins.clear()
      for (i in 0 until places.length()) {
        val p = places.getJSONObject(i)
        val label = when {
          p.optBoolean("pending") -> "…"
          p.has("order") -> p.getString("order")
          p.optBoolean("visited") -> "✓"
          else -> "•"
        }
        val color = when {
          p.optBoolean("pending") -> color("accent")
          p.optBoolean("visited") -> color("success")
          else -> color("action")
        }
        marker(pins.addPlacemark(), point(p), label, color, if (p.optBoolean("selected")) 38 else 29).apply {
          userData = p.getInt("id")
          addTapListener(WeakReference(tap))
        }
      }
      pins.clusterPlacemarks(48.0, 18)
      lastPlaces = places.toString()
    }
    val routeKey = route?.optJSONArray("lines").toString() + route?.optJSONObject("start").toString()
    val refit = routeKey != lastRoute || fit != data.getInt("fit")
    if (themeChanged || refit) {
      fit = data.getInt("fit")
      lastRoute = routeKey
      lines.clear()
      if (route != null) {
        val start = point(route.getJSONObject("start"))
        marker(lines.addPlacemark(), start, "С", locationColor, 30)
        val bounds = mutableListOf(start)
        for (i in 0 until places.length()) bounds.add(point(places.getJSONObject(i)))
        val paths = route.getJSONArray("lines")
        for (i in 0 until paths.length()) {
          val path = paths.getJSONArray(i)
          val points = List(path.length()) { j ->
            val xy = path.getJSONArray(j)
            Point(xy.getDouble(1), xy.getDouble(0))
          }
          bounds.addAll(points)
          if (points.size > 1) lines.addPolyline(Polyline(points)).apply {
            setStrokeColor(locationColor)
            strokeWidth = 5f
            outlineColor = color("surface")
            outlineWidth = 1.5f
          }
        }
        if (refit) child.post {
          if (isAttachedToWindow && lastRoute == routeKey && bounds.size > 1) {
            val pos = map.cameraPosition(Geometry.fromPolyline(Polyline(bounds)))
            map.move(CameraPosition(pos.target, (pos.zoom-1f).coerceIn(3f,16f), 0f, 0f))
          }
        }
      }
    }
    gps.clear()
    data.optJSONObject("position")?.let {
      val here = Point(it.getDouble("latitude"), it.getDouble("longitude"))
      marker(gps.addPlacemark(), here, "", if (data.getBoolean("stale")) color("secondary") else locationColor, 19)
      val force = center != data.getInt("center")
      center = data.getInt("center")
      if (force) follow = true
      if (force || (follow && route == null && !pick))
        map.move(CameraPosition(here, map.cameraPosition.zoom, map.cameraPosition.azimuth, map.cameraPosition.tilt))
    }
    if (north != data.optInt("north")) {
      north = data.optInt("north")
      val camera = map.cameraPosition
      map.move(CameraPosition(camera.target, camera.zoom, 0f, camera.tilt),
        com.yandex.mapkit.Animation(com.yandex.mapkit.Animation.Type.SMOOTH, 0.3f), null)
    }
    val requested = data.optInt("zoomSteps")
    if (zoomSteps != requested) {
      val camera = map.cameraPosition
      val zoom = (camera.zoom + (requested - zoomSteps)).coerceIn(3f, 19f)
      zoomSteps = requested
      map.move(CameraPosition(camera.target, zoom, camera.azimuth, camera.tilt))
    }
  }
}
