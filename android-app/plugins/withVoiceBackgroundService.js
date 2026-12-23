const fs = require('node:fs');
const path = require('node:path');
const {
  AndroidConfig,
  createRunOncePlugin,
  withAndroidManifest,
  withDangerousMod,
  withInfoPlist,
  withMainApplication,
} = require('expo/config-plugins');

const SERVICE_CLASS_SUFFIX = '.voice.TweoVoiceForegroundService';
const IMPORT_LINE_PREFIX = 'import ';

function getPackageName(config) {
  return config.android?.package || 'com.tweovoice.app';
}

function buildForegroundServiceKt(pkg) {
  return `package ${pkg}.voice

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat

class TweoVoiceForegroundService : Service() {

  companion object {
    const val CHANNEL_ID = "tweo_voice_session"
    const val CHANNEL_NAME = "Voice Room Audio"
    const val NOTIFICATION_ID = 41082
    const val EXTRA_TITLE = "extra_title"
    const val EXTRA_SUBTITLE = "extra_subtitle"
    private const val ACTION_STOP = "${pkg}.voice.STOP_FOREGROUND"

    fun start(context: Context, title: String, subtitle: String) {
      val intent = Intent(context, TweoVoiceForegroundService::class.java).apply {
        putExtra(EXTRA_TITLE, title)
        putExtra(EXTRA_SUBTITLE, subtitle)
      }
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        context.startForegroundService(intent)
      } else {
        context.startService(intent)
      }
    }

    fun stop(context: Context) {
      val intent = Intent(context, TweoVoiceForegroundService::class.java).apply {
        action = ACTION_STOP
      }
      try {
        context.stopService(intent)
      } catch (_: Throwable) {
      }
    }
  }

  private var wakeLock: PowerManager.WakeLock? = null

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == ACTION_STOP) {
      stopForegroundCompat()
      stopSelf()
      return START_NOT_STICKY
    }

    val title = intent?.getStringExtra(EXTRA_TITLE)?.takeIf { it.isNotBlank() } ?: "Tweo Voice Room"
    val subtitle = intent?.getStringExtra(EXTRA_SUBTITLE)?.takeIf { it.isNotBlank() }
      ?: "Voice session running in background"

    ensureNotificationChannel()
    val notification = buildNotification(title, subtitle)
    startForegroundSafe(notification)
    acquireWakeLock()
    return START_NOT_STICKY
  }

  override fun onTaskRemoved(rootIntent: Intent?) {
    stopForegroundCompat()
    releaseWakeLock()
    stopSelf()
    super.onTaskRemoved(rootIntent)
  }

  override fun onDestroy() {
    stopForegroundCompat()
    releaseWakeLock()
    super.onDestroy()
  }

  private fun startForegroundSafe(notification: Notification) {
    val hasMicPermission = ContextCompat.checkSelfPermission(
      this,
      Manifest.permission.RECORD_AUDIO
    ) == PackageManager.PERMISSION_GRANTED

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
      val serviceType = if (hasMicPermission) {
        ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE or ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
      } else {
        ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
      }
      startForeground(NOTIFICATION_ID, notification, serviceType)
    } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      if (hasMicPermission) {
        startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
      } else {
        startForeground(NOTIFICATION_ID, notification)
      }
    } else {
      startForeground(NOTIFICATION_ID, notification)
    }
  }

  private fun stopForegroundCompat() {
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
        stopForeground(STOP_FOREGROUND_REMOVE)
      } else {
        @Suppress("DEPRECATION")
        stopForeground(true)
      }
    } catch (_: Throwable) {
    }
  }

  private fun ensureNotificationChannel() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val manager = getSystemService(NotificationManager::class.java) ?: return
    if (manager.getNotificationChannel(CHANNEL_ID) != null) return
    val channel = NotificationChannel(
      CHANNEL_ID,
      CHANNEL_NAME,
      NotificationManager.IMPORTANCE_LOW
    ).apply {
      description = "Keeps live Tweo voice audio connected while using other apps"
      setShowBadge(false)
      enableVibration(false)
      setSound(null, null)
    }
    manager.createNotificationChannel(channel)
  }

  private fun buildNotification(title: String, subtitle: String): Notification {
    val launchIntent = packageManager.getLaunchIntentForPackage(packageName)?.apply {
      flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
    }
    val pendingFlags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    } else {
      PendingIntent.FLAG_UPDATE_CURRENT
    }
    val contentIntent = launchIntent?.let {
      PendingIntent.getActivity(this, 0, it, pendingFlags)
    }

    val smallIcon = applicationInfo.icon.takeIf { it != 0 } ?: android.R.drawable.ic_btn_speak_now

    return NotificationCompat.Builder(this, CHANNEL_ID)
      .setContentTitle(title)
      .setContentText(subtitle)
      .setSmallIcon(smallIcon)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setSilent(true)
      .setCategory(NotificationCompat.CATEGORY_CALL)
      .setPriority(NotificationCompat.PRIORITY_LOW)
      .apply {
        if (contentIntent != null) {
          setContentIntent(contentIntent)
        }
      }
      .build()
  }

  private fun acquireWakeLock() {
    try {
      if (wakeLock?.isHeld == true) return
      val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return
      wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "tweo:VoiceSessionWakeLock").apply {
        setReferenceCounted(false)
        // Safety cap 4 hours; released explicitly on disconnect/destroy.
        acquire(4 * 60 * 60 * 1000L)
      }
    } catch (_: Throwable) {
    }
  }

  private fun releaseWakeLock() {
    try {
      wakeLock?.let {
        if (it.isHeld) {
          it.release()
        }
      }
    } catch (_: Throwable) {
    } finally {
      wakeLock = null
    }
  }
}
`;
}

function buildAudioModuleKt(pkg) {
  return `package ${pkg}.voice

import android.Manifest
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.os.Build
import android.os.Handler
import android.os.Looper
import androidx.core.content.ContextCompat
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.modules.core.DeviceEventManagerModule

class TweoVoiceAudioModule(
  private val reactCtx: ReactApplicationContext
) : ReactContextBaseJavaModule(reactCtx) {

  companion object {
    const val NAME = "TweoVoiceAudioModule"
    const val EVENT_NETWORK_CHANGED = "TweoVoiceNetworkChanged"
    const val EVENT_AUDIO_DEVICES_CHANGED = "TweoVoiceAudioDevicesChanged"
    const val EVENT_AUDIO_INTERRUPTION = "TweoVoiceAudioInterruption"
  }

  private val mainHandler = Handler(Looper.getMainLooper())
  private var monitorsActive = false
  private var listenerCount = 0

  private var lastNetworkKey: String? = null
  private var inPhoneInterruption = false

  private var networkCallback: ConnectivityManager.NetworkCallback? = null
  private var audioDeviceCallback: AudioDeviceCallback? = null
  private var modeChangedListener: AudioManager.OnModeChangedListener? = null
  private var noisyReceiver: BroadcastReceiver? = null

  override fun getName(): String = NAME

  @ReactMethod
  fun addListener(eventName: String) {
    listenerCount += 1
  }

  @ReactMethod
  fun removeListeners(count: Int) {
    listenerCount = maxOf(0, listenerCount - count)
  }

  @ReactMethod
  fun startForegroundSession(title: String?, subtitle: String?, promise: Promise) {
    try {
      TweoVoiceForegroundService.start(
        reactCtx.applicationContext,
        title ?: "Tweo Voice Room",
        subtitle ?: "Live voice connection active"
      )
      promise.resolve(true)
    } catch (e: Throwable) {
      // Do not crash voice room if Android 12+ rejects background-launched foreground service.
      promise.resolve(false)
    }
  }

  @ReactMethod
  fun stopForegroundSession(promise: Promise) {
    try {
      TweoVoiceForegroundService.stop(reactCtx.applicationContext)
      promise.resolve(true)
    } catch (_: Throwable) {
      promise.resolve(false)
    }
  }

  @ReactMethod
  fun startMonitors(promise: Promise) {
    mainHandler.post {
      try {
        if (!monitorsActive) {
          monitorsActive = true
          registerNetworkMonitor()
          registerAudioDeviceMonitor()
          registerInterruptionMonitors()
        }
        promise.resolve(true)
      } catch (e: Throwable) {
        promise.reject("VOICE_MONITOR_START_ERROR", e.message, e)
      }
    }
  }

  @ReactMethod
  fun stopMonitors(promise: Promise) {
    mainHandler.post {
      unregisterAllMonitors()
      promise.resolve(true)
    }
  }

  @ReactMethod
  fun getRoutingDiagnostics(promise: Promise) {
    try {
      val audioManager = reactCtx.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
      val hasMicPerm = ContextCompat.checkSelfPermission(
        reactCtx,
        Manifest.permission.RECORD_AUDIO
      ) == PackageManager.PERMISSION_GRANTED

      val map = Arguments.createMap().apply {
        putBoolean("hasMicPermission", hasMicPerm)
        putInt("androidAudioMode", audioManager?.mode ?: -1)
        @Suppress("DEPRECATION")
        putBoolean("isSpeakerphoneOn", audioManager?.isSpeakerphoneOn ?: false)
        @Suppress("DEPRECATION")
        putBoolean("isBluetoothScoOn", audioManager?.isBluetoothScoOn ?: false)
        putBoolean("isMicrophoneMute", audioManager?.isMicrophoneMute ?: false)

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && audioManager != null) {
          val comm = audioManager.communicationDevice
          putInt("communicationDeviceType", comm?.type ?: -1)
          putString("communicationDeviceRoute", mapDeviceInfoToRoute(comm?.type ?: -1) ?: "unknown")
        } else {
          putInt("communicationDeviceType", -1)
          putString("communicationDeviceRoute", "legacy")
        }
      }
      promise.resolve(map)
    } catch (e: Throwable) {
      promise.reject("VOICE_DIAGNOSTICS_ERROR", e.message, e)
    }
  }

  override fun invalidate() {
    mainHandler.post {
      unregisterAllMonitors()
    }
    try {
      TweoVoiceForegroundService.stop(reactCtx.applicationContext)
    } catch (_: Throwable) {
    }
    super.invalidate()
  }

  private fun emitEvent(eventName: String, payload: com.facebook.react.bridge.WritableMap) {
    if (!reactCtx.hasActiveReactInstance()) return
    try {
      reactCtx
        .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
        .emit(eventName, payload)
    } catch (_: Throwable) {
    }
  }

  private fun registerNetworkMonitor() {
    val cm = reactCtx.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return
    val callback = object : ConnectivityManager.NetworkCallback() {
      override fun onAvailable(network: Network) {
        emitCurrentNetworkState(cm)
      }

      override fun onLost(network: Network) {
        emitCurrentNetworkState(cm)
      }

      override fun onCapabilitiesChanged(network: Network, networkCapabilities: NetworkCapabilities) {
        emitCurrentNetworkState(cm)
      }
    }
    networkCallback = callback
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
      cm.registerDefaultNetworkCallback(callback)
    }
    emitCurrentNetworkState(cm)
  }

  private fun emitCurrentNetworkState(cm: ConnectivityManager) {
    val active = cm.activeNetwork
    val caps = if (active != null) cm.getNetworkCapabilities(active) else null
    val hasInternet = caps?.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) == true &&
      caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED) != false

    val transport = when {
      caps == null || !hasInternet -> "none"
      caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "wifi"
      caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> "cellular"
      caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> "ethernet"
      else -> "other"
    }
    val key = "\${hasInternet}:\${transport}"
    if (key == lastNetworkKey) return
    lastNetworkKey = key

    val params = Arguments.createMap().apply {
      putBoolean("isConnected", hasInternet)
      putString("transport", transport)
    }
    emitEvent(EVENT_NETWORK_CHANGED, params)
  }

  private fun registerAudioDeviceMonitor() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return
    val audioManager = reactCtx.getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return
    val callback = object : AudioDeviceCallback() {
      override fun onAudioDevicesAdded(addedDevices: Array<out AudioDeviceInfo>?) {
        val params = Arguments.createMap().apply {
          putString("reason", "added")
          putArray("routes", collectDeviceRoutes(audioManager))
        }
        emitEvent(EVENT_AUDIO_DEVICES_CHANGED, params)
      }

      override fun onAudioDevicesRemoved(removedDevices: Array<out AudioDeviceInfo>?) {
        val params = Arguments.createMap().apply {
          putString("reason", "removed")
          putArray("routes", collectDeviceRoutes(audioManager))
        }
        emitEvent(EVENT_AUDIO_DEVICES_CHANGED, params)
      }
    }
    audioDeviceCallback = callback
    audioManager.registerAudioDeviceCallback(callback, mainHandler)
  }

  private fun collectDeviceRoutes(audioManager: AudioManager): com.facebook.react.bridge.WritableArray {
    val routes = LinkedHashSet<String>()
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
      val outputs = audioManager.getDevices(AudioManager.GET_DEVICES_OUTPUTS)
      for (info in outputs) {
        mapDeviceInfoToRoute(info.type)?.let { routes.add(it) }
      }
    }
    val arr = Arguments.createArray()
    for (r in routes) arr.pushString(r)
    return arr
  }

  private fun mapDeviceInfoToRoute(type: Int): String? {
    return when (type) {
      AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
      AudioDeviceInfo.TYPE_BLUETOOTH_A2DP,
      26, // TYPE_BLE_HEADSET
      27 -> "bluetooth" // TYPE_BLE_SPEAKER
      AudioDeviceInfo.TYPE_WIRED_HEADSET,
      AudioDeviceInfo.TYPE_WIRED_HEADPHONES,
      AudioDeviceInfo.TYPE_USB_HEADSET,
      AudioDeviceInfo.TYPE_USB_DEVICE -> "headset"
      AudioDeviceInfo.TYPE_BUILTIN_SPEAKER -> "speaker"
      AudioDeviceInfo.TYPE_BUILTIN_EARPIECE -> "earpiece"
      else -> null
    }
  }

  private fun registerInterruptionMonitors() {
    val audioManager = reactCtx.getSystemService(Context.AUDIO_SERVICE) as? AudioManager

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && audioManager != null) {
      val modeListener = AudioManager.OnModeChangedListener { mode ->
        val isPhoneCall = mode == AudioManager.MODE_IN_CALL || mode == AudioManager.MODE_RINGTONE
        if (isPhoneCall && !inPhoneInterruption) {
          inPhoneInterruption = true
          emitInterruption("began", "phone_call")
        } else if (!isPhoneCall && inPhoneInterruption) {
          inPhoneInterruption = false
          emitInterruption("ended", "phone_call_ended")
        }
      }
      modeChangedListener = modeListener
      audioManager.addOnModeChangedListener(reactCtx.mainExecutor, modeListener)
    }

    val receiver = object : BroadcastReceiver() {
      override fun onReceive(context: Context?, intent: Intent?) {
        if (intent?.action == AudioManager.ACTION_AUDIO_BECOMING_NOISY) {
          val params = Arguments.createMap().apply {
            putString("reason", "becoming_noisy")
          }
          emitEvent(EVENT_AUDIO_DEVICES_CHANGED, params)
        }
      }
    }
    noisyReceiver = receiver
    val filter = IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY)
    ContextCompat.registerReceiver(
      reactCtx,
      receiver,
      filter,
      ContextCompat.RECEIVER_NOT_EXPORTED
    )
  }

  private fun emitInterruption(phase: String, reason: String) {
    val params = Arguments.createMap().apply {
      putString("phase", phase)
      putString("reason", reason)
    }
    emitEvent(EVENT_AUDIO_INTERRUPTION, params)
  }

  private fun unregisterAllMonitors() {
    monitorsActive = false
    lastNetworkKey = null
    inPhoneInterruption = false

    networkCallback?.let { cb ->
      val cm = reactCtx.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
      try {
        cm?.unregisterNetworkCallback(cb)
      } catch (_: Throwable) {
      }
    }
    networkCallback = null

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
      audioDeviceCallback?.let { cb ->
        val am = reactCtx.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
        try {
          am?.unregisterAudioDeviceCallback(cb)
        } catch (_: Throwable) {
        }
      }
    }
    audioDeviceCallback = null

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      modeChangedListener?.let { listener ->
        val am = reactCtx.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
        try {
          am?.removeOnModeChangedListener(listener)
        } catch (_: Throwable) {
        }
      }
    }
    modeChangedListener = null

    noisyReceiver?.let { rcv ->
      try {
        reactCtx.unregisterReceiver(rcv)
      } catch (_: Throwable) {
      }
    }
    noisyReceiver = null
  }
}
`;
}

function buildPackageKt(pkg) {
  return `package ${pkg}.voice

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.uimanager.ViewManager

class TweoVoicePackage : ReactPackage {
  override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> {
    return listOf(TweoVoiceAudioModule(reactContext))
  }

  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> {
    return emptyList()
  }
}
`;
}

const withVoiceBackgroundService = (config) => {
  const pkg = getPackageName(config);

  config = withAndroidManifest(config, (modConfig) => {
    const manifest = modConfig.modResults;
    AndroidConfig.Permissions.addPermission(
      manifest,
      'android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK',
    );
    AndroidConfig.Permissions.addPermission(
      manifest,
      'android.permission.FOREGROUND_SERVICE_MICROPHONE',
    );
    AndroidConfig.Permissions.addPermission(
      manifest,
      'android.permission.ACCESS_NETWORK_STATE',
    );

    const mainApp = AndroidConfig.Manifest.getMainApplicationOrThrow(manifest);
    const existingServices = Array.isArray(mainApp.service) ? mainApp.service : [];
    mainApp.service = existingServices.filter(
      (svc) => svc?.$?.['android:name'] !== SERVICE_CLASS_SUFFIX,
    );
    mainApp.service.push({
      $: {
        'android:name': SERVICE_CLASS_SUFFIX,
        'android:exported': 'false',
        'android:foregroundServiceType': 'microphone|mediaPlayback',
        'android:stopWithTask': 'true',
      },
    });
    return modConfig;
  });

  config = withMainApplication(config, (modConfig) => {
    if (modConfig.modResults.language !== 'kt') {
      return modConfig;
    }
    let contents = modConfig.modResults.contents;
    const importStmt = `${IMPORT_LINE_PREFIX}${pkg}.voice.TweoVoicePackage`;
    if (!contents.includes(importStmt)) {
      const pkgLineMatch = contents.match(/^package\s+[^\r\n]+/m);
      if (pkgLineMatch) {
        contents = contents.replace(pkgLineMatch[0], `${pkgLineMatch[0]}\n\n${importStmt}`);
      }
    }
    if (!contents.includes('TweoVoicePackage()')) {
      const anchor = 'PackageList(this).packages.apply {';
      if (contents.includes(anchor)) {
        contents = contents.replace(anchor, `${anchor}\n          add(TweoVoicePackage())`);
      }
    }
    modConfig.modResults.contents = contents;
    return modConfig;
  });

  config = withDangerousMod(config, [
    'android',
    async (modConfig) => {
      const pkgPath = pkg.replace(/\./g, path.sep);
      const voiceDir = path.join(
        modConfig.modRequest.platformProjectRoot,
        'app',
        'src',
        'main',
        'java',
        pkgPath,
        'voice',
      );
      await fs.promises.mkdir(voiceDir, { recursive: true });
      await Promise.all([
        fs.promises.writeFile(
          path.join(voiceDir, 'TweoVoiceForegroundService.kt'),
          buildForegroundServiceKt(pkg),
          'utf8',
        ),
        fs.promises.writeFile(
          path.join(voiceDir, 'TweoVoiceAudioModule.kt'),
          buildAudioModuleKt(pkg),
          'utf8',
        ),
        fs.promises.writeFile(
          path.join(voiceDir, 'TweoVoicePackage.kt'),
          buildPackageKt(pkg),
          'utf8',
        ),
      ]);
      return modConfig;
    },
  ]);

  config = withInfoPlist(config, (modConfig) => {
    const plist = modConfig.modResults;
    const modes = Array.isArray(plist.UIBackgroundModes) ? [...plist.UIBackgroundModes] : [];
    if (!modes.includes('audio')) {
      modes.push('audio');
    }
    plist.UIBackgroundModes = modes;
    if (!plist.NSMicrophoneUsageDescription) {
      plist.NSMicrophoneUsageDescription =
        'Allow Tweo to access your microphone for live voice rooms.';
    }
    return modConfig;
  });

  return config;
};

module.exports = createRunOncePlugin(
  withVoiceBackgroundService,
  'with-voice-background-service',
  '1.0.0',
);
