package by.vandrouka.google

import androidx.credentials.CredentialManager
import androidx.credentials.GetCredentialRequest
import androidx.credentials.exceptions.GetCredentialCancellationException
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

class GoogleNativeModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("VandroukaGoogle")
    AsyncFunction("choose") Coroutine { clientId: String, nonce: String ->
      withContext(Dispatchers.Main) {
        val activity = requireNotNull(appContext.currentActivity)
        val option = GetSignInWithGoogleOption.Builder(clientId).setNonce(nonce).build()
        val request = GetCredentialRequest.Builder().addCredentialOption(option).build()
        try {
          val result = CredentialManager.create(activity).getCredential(activity, request)
          GoogleIdTokenCredential.createFrom(result.credential.data).idToken
        } catch (_: GetCredentialCancellationException) {
          null
        }
      }
    }
  }
}
