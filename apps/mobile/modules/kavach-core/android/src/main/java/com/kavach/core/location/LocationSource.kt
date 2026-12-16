package com.kavach.core.location

interface LocationSource {
  val providerName: String
  fun isAvailable(): Boolean
  fun startUpdates(
    config: LocationRequestConfig,
    onFix: (RawLocationFix) -> Unit,
    onError: (LocationSourceError) -> Unit
  )
  fun stopUpdates()
}
