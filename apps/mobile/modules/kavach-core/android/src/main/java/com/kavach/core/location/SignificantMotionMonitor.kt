package com.kavach.core.location

import android.content.Context
import android.hardware.Sensor
import android.hardware.SensorManager
import android.hardware.TriggerEvent
import android.hardware.TriggerEventListener

/**
 * Optional hardware significant-motion trigger sensor wrapper.
 * Gracefully degrades to no-op if the device lacks TYPE_SIGNIFICANT_MOTION.
 */
class SignificantMotionMonitor(
  context: Context
) {
  private val sensorManager =
    context.applicationContext.getSystemService(Context.SENSOR_SERVICE) as? SensorManager
  private val sensor: Sensor? = sensorManager?.getDefaultSensor(Sensor.TYPE_SIGNIFICANT_MOTION)
  private var activeListener: TriggerEventListener? = null
  private var running = false

  val isSupported: Boolean
    get() = sensor != null

  fun start(onMotionDetected: () -> Unit) {
    val sm = sensorManager ?: return
    val sigSensor = sensor ?: return
    if (running) return
    running = true

    val listener = object : TriggerEventListener() {
      override fun onTrigger(event: TriggerEvent?) {
        onMotionDetected()
        if (running) {
          sm.requestTriggerSensor(this, sigSensor)
        }
      }
    }
    activeListener = listener
    sm.requestTriggerSensor(listener, sigSensor)
  }

  fun stop() {
    running = false
    val sm = sensorManager ?: return
    val sigSensor = sensor ?: return
    val listener = activeListener ?: return
    activeListener = null
    sm.cancelTriggerSensor(listener, sigSensor)
  }
}
