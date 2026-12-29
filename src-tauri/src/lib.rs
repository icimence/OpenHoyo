//! HoyoAuth —— 米哈游账号登录示例（Tauri 重制版）
//!
//! 模块划分与原 Snap.Hutao 对应关系：
//! - constants  ← HoyolabOptions / ApiEndpoints / SaltConstants
//! - cookie     ← Web/Hoyolab/Cookie(.Constant/.Extension)
//! - ds         ← DataSigning/*
//! - http       ← HttpClientConfiguration + HoyolabHttpRequestMessageBuilderExtension
//! - passport   ← PassportClient / HoyoPlayPassportClient
//! - user_api   ← UserClient / BindingClient / AuthClient
//! - device_fp  ← UserFingerprintService / DeviceFpClient
//! - store      ← Model.Entity.User + IUserRepository
//! - service    ← UserService / UserInitializationService / UserCollectionService

// 设备指纹的 json! 宏字段较多，需要提高宏展开递归上限
#![recursion_limit = "256"]

mod commands;
mod constants;
mod cookie;
mod cultivation;
mod daily_note;
mod device_fp;
mod ds;
mod feedback;
mod gacha;
mod gacha_events;
mod gacha_history;
mod gacha_item;
mod gacha_stats;
mod game_record;
mod home;
mod http;
mod models;
mod passport;
mod random;
mod reminders;
mod response;
mod service;
mod startup;
mod state;
mod static_res;
mod store;
mod uigf;
mod uigf_commands;
mod update;
mod user_api;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    // 自动更新与进程重启插件只有桌面端实现
    #[cfg(desktop)]
    let builder = builder
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init());
    builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_notification::init())
        // 官方图片本地缓存协议（见 static_res.rs）
        .register_asynchronous_uri_scheme_protocol("hoyoimg", |ctx, request, responder| {
            let app = ctx.app_handle().clone();
            tauri::async_runtime::spawn(async move {
                responder.respond(static_res::handle_protocol(app, request).await);
            });
        })
        .plugin(
            tauri_plugin_log::Builder::new()
                .targets([
                    tauri_plugin_log::Target::new(tauri_plugin_log::TargetKind::Stdout),
                    tauri_plugin_log::Target::new(tauri_plugin_log::TargetKind::LogDir {
                        file_name: Some("hoyoauth.log".into()),
                    }),
                ])
                .max_file_size(2 * 1024 * 1024)
                .rotation_strategy(tauri_plugin_log::RotationStrategy::KeepOne)
                .level(log::LevelFilter::Info)
                // 行格式与 feedback::parse_log_timestamp 约定一致
                .format(|out, message, record| {
                    out.finish(format_args!(
                        "[{}][{}][{}] {}",
                        chrono::Local::now().format("%Y-%m-%d %H:%M:%S"),
                        record.level(),
                        record.target(),
                        message
                    ))
                })
                .build(),
        )
        .manage(startup::Gate::default())
        .setup(|app| {
            log::info!(
                "应用启动 v{}（tauri {}，{} {}）",
                app.package_info().version,
                tauri::VERSION,
                std::env::consts::OS,
                std::env::consts::ARCH
            );
            // 目录暂不可用时仍显示窗口，允许用户接回磁盘后重试。
            if let Err(e) = startup::prepare(app.handle()) {
                log::warn!(
                    "[startup] 等待恢复原数据 retcode={} message={}",
                    e.code,
                    e.message
                );
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            startup::ensure_storage,
            commands::list_users,
            commands::qr_login_create,
            commands::qr_login_poll,
            commands::mobile_captcha_send,
            commands::mobile_captcha_login,
            commands::cookie_login,
            commands::remove_user,
            commands::refresh_cookie_token,
            commands::refresh_role_avatar,
            commands::export_user_cookies,
            commands::gacha_archives,
            commands::gacha_statistics,
            gacha_events::gacha_countdown,
            home::home_feed,
            home::home_announcement,
            commands::gacha_remove_archive,
            uigf_commands::uigf_import,
            uigf_commands::uigf_export,
            commands::gacha_refresh_by_stoken,
            commands::gacha_refresh_by_web_cache,
            commands::gacha_refresh_by_manual,
            commands::daily_note,
            reminders::reminder_status,
            reminders::reminder_save,
            reminders::reminder_test,
            reminders::reminder_resume,
            commands::card_create_verification,
            commands::card_verify_verification,
            commands::chronicle_list,
            commands::chronicle_refresh,
            commands::avatar_property_refresh,
            commands::avatar_property_cache,
            cultivation::cultivation_list,
            cultivation::cultivation_change,
            feedback::feedback_submit,
            update::update_notice,
            update::update_notes,
            update::android_update_download,
            static_res::static_res_status,
            static_res::static_res_estimate,
            static_res::static_res_activity,
            static_res::static_res_set_enabled,
            static_res::static_res_download,
            static_res::static_res_cancel,
            static_res::static_res_clear,
            static_res::guide_set_step,
            static_res::data_folder_check,
            static_res::data_folder_set,
            static_res::data_folder_open,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
