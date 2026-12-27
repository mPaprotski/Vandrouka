package by.vandrouka.maps

import expo.modules.kotlin.modules.ModuleDefinitionBuilder

internal fun ModuleDefinitionBuilder.registerProvider() {
  Constant("supportsYandex") { true }
  View(YandexView::class) {
    Events("onMapEvent")
    Prop("payload") { view: YandexView, data: String -> view.update(data) }
  }
}
