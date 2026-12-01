package com.cineby.tv.data.api

import android.content.Context
import com.cineby.tv.BuildConfig
import com.cineby.tv.CinebyTvApp
import kotlinx.serialization.json.Json
import okhttp3.Cache
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.logging.HttpLoggingInterceptor
import retrofit2.Retrofit
import retrofit2.converter.kotlinx.serialization.asConverterFactory
import java.io.File
import java.util.concurrent.TimeUnit

object ApiClient {

    private const val PREF_KEY_SERVER_URL = "custom_backend_url"
    private const val PREF_KEY_LOCAL_URL = "local_backend_url"
    private const val DEFAULT_URL = BuildConfig.BACKEND_API_URL
    const val CLOUD_URL = BuildConfig.BACKEND_CLOUD_URL

    val json = Json {
        ignoreUnknownKeys = true
        coerceInputValues = true
        isLenient = true
    }

    @Volatile
    private var currentBaseUrl: String? = null

    fun getBaseUrl(): String {
        currentBaseUrl?.let { return it }
        val saved = try {
            val prefs = CinebyTvApp.appContext.getSharedPreferences("cineby_config", Context.MODE_PRIVATE)
            prefs.getString(PREF_KEY_SERVER_URL, null)
        } catch (_: Exception) {
            null
        }

        val url = if (!saved.isNullOrBlank()) {
            if (saved.endsWith("/")) saved else "$saved/"
        } else {
            if (DEFAULT_URL.endsWith("/")) DEFAULT_URL else "$DEFAULT_URL/"
        }
        currentBaseUrl = url
        return url
    }

    fun setBaseUrl(newUrl: String) {
        val formatted = if (newUrl.endsWith("/")) newUrl else "$newUrl/"
        currentBaseUrl = formatted
        try {
            val prefs = CinebyTvApp.appContext.getSharedPreferences("cineby_config", Context.MODE_PRIVATE)
            prefs.edit().putString(PREF_KEY_SERVER_URL, formatted).apply()
        } catch (_: Exception) {}

        synchronized(this) {
            _cinebyApi = null
        }
    }

    /** Last LAN URL that answered /health; used as the Local preset for the Cloud/Local toggle. */
    fun rememberLocalUrl(url: String) {
        try {
            val prefs = CinebyTvApp.appContext.getSharedPreferences("cineby_config", Context.MODE_PRIVATE)
            prefs.edit().putString(PREF_KEY_LOCAL_URL, url).apply()
        } catch (_: Exception) {}
    }

    fun getLocalUrl(): String? {
        return try {
            val prefs = CinebyTvApp.appContext.getSharedPreferences("cineby_config", Context.MODE_PRIVATE)
            prefs.getString(PREF_KEY_LOCAL_URL, null)
        } catch (_: Exception) {
            null
        }
    }

    private val headerInterceptor = Interceptor { chain ->
        val originalRequest = chain.request()
        val modifiedRequest = originalRequest.newBuilder()
            .header("Accept", "application/json, text/plain, */*")
            .header("User-Agent", "CinebyTV-Client/1.0 (Android TV)")
            .build()
        chain.proceed(modifiedRequest)
    }

    val okHttpClient: OkHttpClient by lazy {
        OkHttpClient.Builder()
            // Honours the backend's Cache-Control max-age: repeat loads come from disk, no network.
            .cache(Cache(File(CinebyTvApp.appContext.cacheDir, "http"), 20L * 1024 * 1024))
            .addInterceptor(headerInterceptor)
            .apply {
                if (BuildConfig.DEBUG) addInterceptor(HttpLoggingInterceptor().apply {
                    level = HttpLoggingInterceptor.Level.BASIC
                })
            }
            .connectTimeout(30, TimeUnit.SECONDS)
            .readTimeout(45, TimeUnit.SECONDS)
            .writeTimeout(30, TimeUnit.SECONDS)
            .build()
    }

    private fun buildRetrofit(baseUrl: String): Retrofit {
        return Retrofit.Builder()
            .baseUrl(baseUrl)
            .client(okHttpClient)
            .addConverterFactory(json.asConverterFactory("application/json".toMediaType()))
            .build()
    }

    @Volatile
    private var _cinebyApi: CinebyApiService? = null
    val cinebyApi: CinebyApiService
        get() = _cinebyApi ?: synchronized(this) {
            _cinebyApi ?: buildRetrofit(getBaseUrl()).create(CinebyApiService::class.java).also { _cinebyApi = it }
        }
}
