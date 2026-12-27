package by.vandrouka.maps

import expo.modules.kotlin.modules.ModuleDefinitionBuilder

internal fun ModuleDefinitionBuilder.registerProvider() {
  Constant("supportsYandex") { false }
}
