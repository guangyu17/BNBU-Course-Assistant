package cn.bnbuhelper.mobile;

import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import java.io.IOException;
import java.security.GeneralSecurityException;
import java.security.KeyStore;
import java.util.HashMap;
import java.util.Map;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import org.json.JSONException;
import org.json.JSONObject;
import static java.nio.charset.StandardCharsets.UTF_8;

final class Vault {
    private static final String ALIAS = "bnbu.mis.v1";
    private final MainActivity app;
    private final SharedPreferences store;
    Vault(MainActivity activity) {
        app = activity;
        store = app.getSharedPreferences("mis", MainActivity.MODE_PRIVATE);
    }

    private SecretKey key(boolean create) throws GeneralSecurityException, IOException {
        KeyStore keys = KeyStore.getInstance("AndroidKeyStore");
        keys.load(null);
        if (keys.containsAlias(ALIAS)) return (SecretKey) keys.getKey(ALIAS, null);
        if (!create) throw new GeneralSecurityException("Missing key");
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return generator.generateKey();
    }

    private boolean save(JSONObject data) throws GeneralSecurityException, IOException {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, key(true));
        byte[] blob = cipher.doFinal(data.toString().getBytes(UTF_8));
        return store.edit().putString("iv", Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP))
                .putString("blob", Base64.encodeToString(blob, Base64.NO_WRAP)).commit();
    }

    private JSONObject read() throws GeneralSecurityException, IOException, JSONException {
        byte[] iv = Base64.decode(store.getString("iv", ""), Base64.NO_WRAP);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, key(false), new GCMParameterSpec(128, iv));
        byte[] clear = cipher.doFinal(Base64.decode(store.getString("blob", ""), Base64.NO_WRAP));
        return new JSONObject(new String(clear, UTF_8));
    }

    void handle(String command, JSONObject data, int id, Portal portal) {
        app.io.execute(() -> {
            Map<String,Object> response = new HashMap<>();
            boolean saved = store.contains("blob");
            try {
                switch (command) {
                    case "vault:save":
                        if (!data.getString("account").matches("[A-Za-z0-9_.@-]{2,64}")
                                || data.getString("secret").isEmpty() || data.getString("secret").length() > 200) {
                            response.put("error", "请检查学号、邮箱和密码格式。");
                            response.put("ok", false);
                        } else {
                            response.put("ok", save(data));
                            response.put("account", data.getString("account"));
                        }
                        break;
                    case "vault:clear":
                        response.put("ok", store.edit().clear().commit());
                        break;
                    case "vault:status":
                        response.put("available", true);
                        response.put("locked", false);
                        response.put("account", saved ? read().getString("account") : "");
                        break;
                    case "vault:verify":
                        JSONObject credentials = read();
                        app.runOnUiThread(() -> portal.login(credentials, id));
                        return;
                }
            } catch (GeneralSecurityException | IOException | JSONException | IllegalArgumentException ex) {
                response.put("ok", false);
                response.put("locked", saved);
                response.put("account", "");
                response.put("error", "无法读取本机密钥，请删除旧记录后重新保存或手动登录。");
            }
            app.runOnUiThread(() -> app.resolve(id, new JSONObject(response).toString()));
        });
    }
}
