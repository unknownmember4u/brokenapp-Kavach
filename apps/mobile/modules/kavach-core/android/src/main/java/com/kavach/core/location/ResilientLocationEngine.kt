package com.kavach.core.location

/**
 * Coordinates primary FusedLocationSource with automatic fallback to PlatformLocationSource
 * when Google Play Services is unavailable or returns a recoverable failure.
 */
class ResilientLocationEngine(
  private val primarySource: LocationSource,
  private val fallbackSource: LocationSource
) {
  var activeProviderName: String = primarySource.providerName
    private set

  private var currentSource: LocationSource? = null
  private var lastConfig: LocationRequestConfig? = null

  fun start(
    config: LocationRequestConfig,
    onFix: (RawLocationFix) -> Unit,
    onError: (LocationSourceError) -> Unit
  ) {
    lastConfig = config
    if (primarySource.isAvailable()) {
      startWithSource(primarySource, allowFallback = true, config, onFix, onError)
    } else {
      startWithSource(fallbackSource, allowFallback = false, config, onFix, onError)
    }
  }

  fun updateConfig(
    config: LocationRequestConfig,
    onFix: (RawLocationFix) -> Unit,
    onError: (LocationSourceError) -> Unit
  ) {
    if (lastConfig == config && currentSource != null) {
      return
    }
    start(config, onFix, onError)
  }

  fun stop() {
    currentSource?.stopUpdates()
    currentSource = null
    lastConfig = null
  }

  private fun startWithSource(
    source: LocationSource,
    allowFallback: Boolean,
    config: LocationRequestConfig,
    onFix: (RawLocationFix) -> Unit,
    onError: (LocationSourceError) -> Unit
  ) {
    currentSource?.stopUpdates()
    currentSource = source
    activeProviderName = source.providerName

    source.startUpdates(
      config = config,
      onFix = onFix,
      onError = { error ->
        if (allowFallback && error.recoverableByFallback) {
          startWithSource(fallbackSource, allowFallback = false, config, onFix, onError)
        } else {
          onError(error)
        }
      }
    )
  }
}
