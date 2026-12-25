//! Mobile platform hooks (Android + iOS).
//!
//! Android and iOS share the exact same hook surface here: the
//! mobile webviews expose no browser-process argument surface and
//! no title-bar styling, so both hooks are no-ops by design
//! (documented limitation). One module serves both targets; split
//! it into per-OS modules only when Android and iOS behavior here
//! actually diverges. App-specific mobile operations (intents on
//! Android, permissions on iOS) belong in the consuming app's own
//! additions, not the shared template core.

use tauri::{webview::WebviewWindowBuilder, Manager};

#[allow(dead_code)]
pub fn apply_browser_args<'a, R: tauri::Runtime, M: Manager<R>>(
    builder: WebviewWindowBuilder<'a, R, M>,
    _args: &str,
) -> WebviewWindowBuilder<'a, R, M> {
    builder
}

#[allow(dead_code)]
pub fn apply_title_bar_style<'a, R: tauri::Runtime, M: Manager<R>>(
    builder: WebviewWindowBuilder<'a, R, M>,
    _style: Option<&str>,
) -> WebviewWindowBuilder<'a, R, M> {
    builder
}

/// No holiday-variant runtime window/tray icon surface on mobile
/// (the variant applies to the launcher icon instead — see
/// `apply_alternate_icon` / `apply_launcher_icon`).
#[cfg(desktop)]
pub fn load_holiday_icon(
    _variant: crate::holiday::Variant,
) -> Option<tauri::image::Image<'static>> {
    None
}

/// iOS: switch the Home Screen icon to the named alternate
/// (`CFBundleAlternateIcons` in the generated Info.plist, stamped
/// by the builder from `icons/holiday/ios/`), or back to primary
/// with None. `UIApplication.setAlternateIconName` is the
/// documented API; the system may alert the user on change.
#[cfg(target_os = "ios")]
pub fn apply_alternate_icon(variant: Option<crate::holiday::Variant>) {
    use objc2::runtime::AnyObject;
    use objc2::{class, msg_send};

    let name: Option<&str> = match variant {
        Some(crate::holiday::Variant::Christmas) => Some("AppIcon-Christmas"),
        Some(crate::holiday::Variant::NewYear) => Some("AppIcon-NewYear"),
        Some(crate::holiday::Variant::Halloween) => Some("AppIcon-Halloween"),
        None => None,
    };
    unsafe {
        let app: *mut AnyObject = msg_send![class!(UIApplication), sharedApplication];
        let name_obj: *mut AnyObject = match name {
            Some(n) => {
                let c = std::ffi::CString::new(n).unwrap_or_default();
                msg_send![class!(NSString), stringWithUTF8String: c.as_ptr()]
            }
            None => std::ptr::null_mut(),
        };
        let _: () = msg_send![app, setAlternateIconName: name_obj completionHandler: std::ptr::null_mut::<AnyObject>()];
    }
}

/// Android JNI harness + launcher-icon alias switching. The
/// manifest declares one activity-alias per icon variant (see
/// scripts/android/patch-manifest.mjs); enabling exactly one at a
/// time is the standard technique (Discord/Todoist class). The
/// first switch away from the manifest-default launcher disables
/// it explicitly, which the system may reward with one app
/// restart; later switches reset the previous alias to its
/// manifest DEFAULT state, which does not kill the app.
#[cfg(target_os = "android")]
mod android_impl {
    use jni::{objects::{JObject, JString, JValue}, JNIEnv};

    const STATE_DEFAULT: i32 = 0;
    const STATE_ENABLED: i32 = 1;
    const STATE_DISABLED: i32 = 2;
    const DONT_KILL_APP: i32 = 1;

    fn with_env<R>(
        f: impl for<'a> FnOnce(&mut JNIEnv<'a>, &JObject<'a>) -> Result<R, String>,
    ) -> Result<R, String> {
        let ctx = ndk_context::android_context();
        let vm = unsafe { jni::JavaVM::from_raw(ctx.vm() as *mut _) }
            .map_err(|e| format!("jni vm: {e}"))?;
        let mut env = vm
            .attach_current_thread()
            .map_err(|e| format!("jni attach: {e}"))?;
        let context = unsafe { JObject::from_raw(ctx.context() as *mut _) };
        f(&mut env, &context)
    }

    fn clear_exc(env: &mut JNIEnv) {
        if env.exception_check().unwrap_or(false) {
            let _ = env.exception_clear();
        }
    }

    fn call<'e, 'o>(
        env: &mut JNIEnv<'e>,
        obj: &JObject<'e>,
        name: &str,
        sig: &str,
        args: &[JValue<'e, 'o>],
    ) -> Result<JObject<'e>, String> {
        match env.call_method(obj, name, sig, args) {
            Ok(v) => v.l().map_err(|e| format!("{name}: {e}")),
            Err(e) => {
                clear_exc(env);
                Err(format!("{name}: {e}"))
            }
        }
    }

    fn package_manager<'a>(
        env: &mut JNIEnv<'a>,
        ctx: &JObject<'a>,
    ) -> Result<JObject<'a>, String> {
        call(env, ctx, "getPackageManager", "()Landroid/content/pm/PackageManager;", &[])
    }

    fn jstring<'a>(env: &mut JNIEnv<'a>, obj: &JObject<'a>) -> Result<String, String> {
        match env.call_method(obj, "toString", "()Ljava/lang/String;", &[]) {
            Ok(v) => {
                let s: JString = v.l().map_err(|e| e.to_string())?.into();
                env.get_string(&s)
                    .map(|js| js.to_string_lossy().into_owned())
                    .map_err(|e| e.to_string())
            }
            Err(e) => Err(e.to_string()),
        }
    }

    fn component_name<'a>(
        env: &mut JNIEnv<'a>,
        pkg: &str,
        cls: &str,
    ) -> Result<JObject<'a>, String> {
        let cls_name = env.find_class("android/content/ComponentName").map_err(|e| e.to_string())?;
        let pkg_s = env.new_string(pkg).map_err(|e| e.to_string())?;
        let cls_s = env.new_string(cls).map_err(|e| e.to_string())?;
        env.new_object(
            cls_name,
            "(Ljava/lang/String;Ljava/lang/String;)V",
            &[JValue::Object(&pkg_s.into()), JValue::Object(&cls_s.into())],
        )
        .map_err(|e| e.to_string())
    }

    fn get_alias_state(
        env: &mut JNIEnv,
        pm: &JObject,
        component: &JObject,
    ) -> Result<i32, String> {
        match env.call_method(
            pm,
            "getComponentEnabledSetting",
            "(Landroid/content/ComponentName;)I",
            &[JValue::Object(component)],
        ) {
            Ok(v) => v.i().map_err(|e| e.to_string()),
            Err(e) => {
                clear_exc(env);
                Err(e.to_string())
            }
        }
    }

    fn set_alias_state(
        env: &mut JNIEnv,
        pm: &JObject,
        component: &JObject,
        state: i32,
    ) -> Result<(), String> {
        env.call_method(
            pm,
            "setComponentEnabledSetting",
            "(Landroid/content/ComponentName;II)V",
            &[
                JValue::Object(component),
                JValue::Int(state),
                JValue::Int(DONT_KILL_APP),
            ],
        )
        .map(|_| ())
        .map_err(|e| {
            clear_exc(env);
            e.to_string()
        })
    }

    const ALIASES: [&str; 5] = [
        "AliasDefault",
        "AliasDefaultClone",
        "AliasChristmas",
        "AliasNewYear",
        "AliasHalloween",
    ];

    /// Effective enabled state: explicit ENABLED, or DEFAULT with a
    /// manifest-enabled alias (only AliasDefault ships enabled).
    fn effectively_enabled(state: i32, alias: &str) -> bool {
        state == STATE_ENABLED || (state == STATE_DEFAULT && alias == "AliasDefault")
    }

    pub fn apply_launcher_icon(variant: Option<crate::holiday::Variant>) {
        let target = match variant {
            Some(crate::holiday::Variant::Christmas) => "AliasChristmas",
            Some(crate::holiday::Variant::NewYear) => "AliasNewYear",
            Some(crate::holiday::Variant::Halloween) => "AliasHalloween",
            None => "AliasDefaultClone",
        };
        let _ = with_env(|env, ctx| {
            let pm = package_manager(env, ctx)?;
            let pkg_obj = call(env, ctx, "getPackageName", "()Ljava/lang/String;", &[])?;
            let pkg = jstring(env, &pkg_obj)?;
            let mut current: Option<&str> = None;
            for alias in ALIASES {
                let cls = format!("{pkg}.{alias}");
                let comp = component_name(env, &pkg, &cls)?;
                let state = get_alias_state(env, &pm, &comp)?;
                if effectively_enabled(state, alias) {
                    current = Some(alias);
                    break;
                }
            }
            if current == Some(target) {
                return Ok(());
            }
            if variant.is_none()
                && matches!(current, Some("AliasDefault") | Some("AliasDefaultClone"))
            {
                return Ok(());
            }
            let target_cls = format!("{pkg}.{target}");
            let target_comp = component_name(env, &pkg, &target_cls)?;
            set_alias_state(env, &pm, &target_comp, STATE_ENABLED)?;
            if let Some(current_alias) = current {
                let cur_cls = format!("{pkg}.{current_alias}");
                let cur_comp = component_name(env, &pkg, &cur_cls)?;
                // First switch away from the manifest-default
                // launcher must disable it explicitly (the system
                // may restart the app once — documented behavior);
                // later switches reset to manifest DEFAULT, which
                // does not kill the app.
                let next_state = if current_alias == "AliasDefault" {
                    STATE_DISABLED
                } else {
                    STATE_DEFAULT
                };
                set_alias_state(env, &pm, &cur_comp, next_state)?;
            }
            Ok(())
        });
    }
}

/// Android: switch the launcher icon alias for the variant (or
/// back to the default icon when None).
#[cfg(target_os = "android")]
pub fn apply_launcher_icon(variant: Option<crate::holiday::Variant>) {
    android_impl::apply_launcher_icon(variant);
}
