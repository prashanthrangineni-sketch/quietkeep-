package com.pranix.quietkeep.plugins;

import android.os.Build;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyPermanentlyInvalidatedException;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import android.util.Log;

import androidx.annotation.NonNull;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import androidx.fragment.app.FragmentActivity;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.nio.charset.StandardCharsets;
import java.security.KeyPairGenerator;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.PrivateKey;
import java.security.PublicKey;
import java.security.Signature;
import java.security.spec.ECGenParameterSpec;

/**
 * BiometricProofPlugin - the phone half of the server-checked fingerprint proof
 * (item 3.6, 3 Dec 2026). The server half is src/lib/biometric-proof.js.
 *
 * A P-256 signing key is made inside the Android Keystore (the phone's secure
 * hardware). It is marked "user authentication required" for every use, so
 * Android itself refuses to sign with it unless a strong fingerprint/face
 * check has just succeeded through BiometricPrompt with this key attached. It
 * is also destroyed if a new fingerprint is added to the phone. The private
 * half never leaves the hardware; only the public half is sent to the server.
 *
 * JS (window.Capacitor.Plugins.BiometricProof):
 *   status()                     -> { available, hasKey, keyId }
 *   enroll()                     -> { publicKey (base64 X.509), keyId }
 *   sign({ challenge, reason })  -> { success, signature, keyId } |
 *                                   { success: false, reason }
 */
@CapacitorPlugin(name = "BiometricProof")
public class BiometricProofPlugin extends Plugin {
    private static final String TAG = "QK_BIO_PROOF";
    private static final String KEYSTORE = "AndroidKeyStore";
    private static final String ALIAS = "qk_biometric_proof_v1";
    private static final int STRONG = BiometricManager.Authenticators.BIOMETRIC_STRONG;

    private boolean strongBiometricReady() {
        try {
            return BiometricManager.from(getContext()).canAuthenticate(STRONG) == BiometricManager.BIOMETRIC_SUCCESS;
        } catch (Exception e) {
            return false;
        }
    }

    private static KeyStore keyStore() throws Exception {
        KeyStore ks = KeyStore.getInstance(KEYSTORE);
        ks.load(null);
        return ks;
    }

    private static String keyIdFor(byte[] spki) throws Exception {
        byte[] h = MessageDigest.getInstance("SHA-256").digest(spki);
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < 8; i++) sb.append(String.format("%02x", h[i]));
        return sb.toString();
    }

    private static PublicKey publicKey() throws Exception {
        KeyStore ks = keyStore();
        if (!ks.containsAlias(ALIAS)) return null;
        java.security.cert.Certificate cert = ks.getCertificate(ALIAS);
        return cert == null ? null : cert.getPublicKey();
    }

    private static void deleteKey() {
        try { keyStore().deleteEntry(ALIAS); } catch (Exception ignored) {}
    }

    private static PublicKey createKey() throws Exception {
        KeyPairGenerator kpg = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, KEYSTORE);
        KeyGenParameterSpec.Builder b = new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_SIGN)
            .setAlgorithmParameterSpec(new ECGenParameterSpec("secp256r1"))
            .setDigests(KeyProperties.DIGEST_SHA256)
            .setUserAuthenticationRequired(true);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            // Every single use needs a fresh strong biometric check.
            b.setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            b.setInvalidatedByBiometricEnrollment(true);
        }
        kpg.initialize(b.build());
        return kpg.generateKeyPair().getPublic();
    }

    @PluginMethod
    public void status(PluginCall call) {
        JSObject res = new JSObject();
        res.put("available", strongBiometricReady());
        try {
            PublicKey pk = publicKey();
            res.put("hasKey", pk != null);
            res.put("keyId", pk != null ? keyIdFor(pk.getEncoded()) : null);
        } catch (Exception e) {
            res.put("hasKey", false);
            res.put("keyId", null);
        }
        call.resolve(res);
    }

    /** Make the key if there is none (or it was invalidated) and return its public half. */
    @PluginMethod
    public void enroll(PluginCall call) {
        if (!strongBiometricReady()) { call.reject("no_strong_biometric"); return; }
        try {
            PublicKey pk = publicKey();
            if (pk == null || !usable()) {
                deleteKey();
                pk = createKey();
            }
            byte[] spki = pk.getEncoded();
            JSObject res = new JSObject();
            res.put("publicKey", Base64.encodeToString(spki, Base64.NO_WRAP));
            res.put("keyId", keyIdFor(spki));
            call.resolve(res);
        } catch (Exception e) {
            Log.w(TAG, "enroll failed: " + e.getClass().getSimpleName());
            call.reject("enroll_failed");
        }
    }

    /** False when Android has invalidated the key (new fingerprint added). */
    private static boolean usable() {
        try {
            Signature s = Signature.getInstance("SHA256withECDSA");
            s.initSign((PrivateKey) keyStore().getKey(ALIAS, null));
            return true;
        } catch (KeyPermanentlyInvalidatedException e) {
            return false;
        } catch (Exception e) {
            // UserNotAuthenticatedException etc. are expected here: the key is fine.
            return true;
        }
    }

    @PluginMethod
    public void sign(PluginCall call) {
        final String challenge = call.getString("challenge");
        final String reason = call.getString("reason", "Confirm with fingerprint");
        if (challenge == null || challenge.isEmpty() || challenge.length() > 1024) { fail(call, "no_challenge"); return; }
        if (!strongBiometricReady()) { fail(call, "no_strong_biometric"); return; }

        final Signature sig;
        final String keyId;
        try {
            KeyStore ks = keyStore();
            PrivateKey key = (PrivateKey) ks.getKey(ALIAS, null);
            if (key == null) { fail(call, "no_key"); return; }
            keyId = keyIdFor(ks.getCertificate(ALIAS).getPublicKey().getEncoded());
            sig = Signature.getInstance("SHA256withECDSA");
            sig.initSign(key);
        } catch (KeyPermanentlyInvalidatedException e) {
            deleteKey();
            fail(call, "key_invalidated");
            return;
        } catch (Exception e) {
            Log.w(TAG, "sign init failed: " + e.getClass().getSimpleName());
            fail(call, "sign_init_failed");
            return;
        }

        final FragmentActivity activity = getActivity();
        if (activity == null) { fail(call, "no_activity"); return; }

        activity.runOnUiThread(() -> {
            try {
                BiometricPrompt prompt = new BiometricPrompt(activity, ContextCompat.getMainExecutor(activity),
                    new BiometricPrompt.AuthenticationCallback() {
                        @Override
                        public void onAuthenticationSucceeded(@NonNull BiometricPrompt.AuthenticationResult result) {
                            try {
                                BiometricPrompt.CryptoObject co = result.getCryptoObject();
                                Signature s = co != null ? co.getSignature() : null;
                                if (s == null) { fail(call, "no_crypto"); return; }
                                s.update(challenge.getBytes(StandardCharsets.UTF_8));
                                byte[] out = s.sign();
                                JSObject res = new JSObject();
                                res.put("success", true);
                                res.put("signature", Base64.encodeToString(out, Base64.NO_WRAP));
                                res.put("keyId", keyId);
                                call.resolve(res);
                            } catch (Exception e) {
                                Log.w(TAG, "signing failed: " + e.getClass().getSimpleName());
                                fail(call, "sign_failed");
                            }
                        }

                        @Override
                        public void onAuthenticationError(int code, @NonNull CharSequence msg) {
                            fail(call, code == BiometricPrompt.ERROR_USER_CANCELED || code == BiometricPrompt.ERROR_NEGATIVE_BUTTON
                                ? "cancelled" : "error_" + code);
                        }
                        // onAuthenticationFailed (one wrong finger) is not final: the prompt stays up.
                    });
                BiometricPrompt.PromptInfo info = new BiometricPrompt.PromptInfo.Builder()
                    .setTitle(reason)
                    .setNegativeButtonText("Cancel")
                    .setAllowedAuthenticators(STRONG)
                    .setConfirmationRequired(false)
                    .build();
                prompt.authenticate(info, new BiometricPrompt.CryptoObject(sig));
            } catch (Exception e) {
                Log.w(TAG, "prompt failed: " + e.getClass().getSimpleName());
                fail(call, "prompt_failed");
            }
        });
    }

    private static void fail(PluginCall call, String reason) {
        JSObject res = new JSObject();
        res.put("success", false);
        res.put("reason", reason);
        call.resolve(res);
    }
}
