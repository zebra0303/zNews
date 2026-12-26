package kr.pe.zlog.znews.network

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.os.Handler
import android.os.Looper
import android.webkit.WebSettings

/**
 * Observes Android network connectivity and maps online/offline status to WebView cache modes
 * so the PWA shell and cached articles remain readable when offline.
 */
class NetworkMonitor(context: Context) {

  private val appContext = context.applicationContext
  private val connectivityManager =
    appContext.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
  private val mainHandler = Handler(Looper.getMainLooper())
  private var callback: ConnectivityManager.NetworkCallback? = null

  fun register(onOnlineChanged: (Boolean) -> Unit) {
    if (callback != null) return
    val cm = connectivityManager ?: return

    val networkCallback = object : ConnectivityManager.NetworkCallback() {
      override fun onAvailable(network: Network) {
        notifyState(onOnlineChanged)
      }

      override fun onLost(network: Network) {
        notifyState(onOnlineChanged)
      }

      override fun onCapabilitiesChanged(network: Network, networkCapabilities: NetworkCapabilities) {
        notifyState(onOnlineChanged)
      }
    }

    try {
      cm.registerDefaultNetworkCallback(networkCallback)
      callback = networkCallback
      notifyState(onOnlineChanged)
    } catch (_: Exception) {
      // Fall back to default online assumption if system denies callback registration.
    }
  }

  fun unregister() {
    val active = callback ?: return
    callback = null
    try {
      connectivityManager?.unregisterNetworkCallback(active)
    } catch (_: Exception) {
      // Ignore already-unregistered callback errors.
    }
  }

  private fun notifyState(onOnlineChanged: (Boolean) -> Unit) {
    val online = isCurrentlyOnline(appContext)
    mainHandler.post { onOnlineChanged(online) }
  }

  companion object {
    fun isCurrentlyOnline(context: Context): Boolean {
      val cm =
        context.applicationContext.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
          ?: return true
      val activeNetwork = cm.activeNetwork ?: return false
      val capabilities = cm.getNetworkCapabilities(activeNetwork) ?: return false
      return capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) &&
        capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
    }

    fun resolveWebViewCacheMode(isOnline: Boolean): Int {
      return if (isOnline) {
        WebSettings.LOAD_DEFAULT
      } else {
        WebSettings.LOAD_CACHE_ELSE_NETWORK
      }
    }
  }
}
