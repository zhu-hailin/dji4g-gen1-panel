use super::commands::is_allowed_release_url;
use super::*;
mod settings_persistence;

#[test]
fn action_input_never_accepts_unknown_fields_or_unlisted_actions() {
    assert!(serde_json::from_str::<ActionInput>(r#"{"kind":"refresh"}"#).is_ok());
    assert!(
        serde_json::from_str::<ActionInput>(r#"{"kind":"refresh","arbitrary":"AT+x"}"#).is_err()
    );
    assert!(serde_json::from_str::<ActionInput>(r#"{"kind":"send_at"}"#).is_err());
    assert!(serde_json::from_str::<ActionInput>(r#"{"kind":"check_update"}"#).is_err());
    assert!(
        serde_json::from_str::<ActionInput>(r#"{"kind":"run_tool_read","id":"ModemFirmware"}"#)
            .is_ok()
    );
    assert!(parse_id("+1", "operation_id").is_err());
    assert!(parse_id("0", "operation_id").is_err());
    assert!(parse_id("http://127.0.0.1", "operation_id").is_err());
}

#[test]
fn native_prepare_rejects_unrelated_fields_and_bad_parameters() {
    for bad in [
        json!({"action":"edit_apn","cid":1,"apn":"", "enabled":false}),
        json!({"action":"edit_apn","cid":0,"apn":"test"}),
        json!({"action":"edit_apn","cid":17,"apn":"test"}),
        json!({"action":"edit_apn","cid":1,"apn":"bad,apn"}),
        json!({"action":"toggle_hotspot","enabled":true,"cid":1}),
        json!({"action":"restart_module","target":"arbitrary AT"}),
        json!({"action":"apply_dns_profile","target":"not-ip"}),
        json!({"action":"warm"}),
    ] {
        assert!(
            serde_json::from_value::<ActionPrepare>(bad)
                .ok()
                .and_then(|r| r.into_action().ok())
                .is_none()
        );
    }
    let profile = serde_json::from_value::<ActionPrepare>(
        json!({"action":"set_verified_usb_network_profile","profile":"dji_ndis"}),
    )
    .unwrap()
    .into_action()
    .unwrap();
    assert!(matches!(
        profile,
        ActionKind::SetVerifiedUsbNetworkProfile {
            profile: dji4g_domain::UsbNetworkProfile::DjiNdis
        }
    ));
}

#[test]
fn only_github_project_https_release_urls_are_allowed() {
    for good in [
        RELEASE_API,
        "https://github.com/zhu-hailin/dji4g-gen1-panel/releases/tag/v1.18.0",
    ] {
        assert!(is_allowed_release_url(good));
    }
    for bad in [
        "http://github.com/zhu-hailin/dji4g-gen1-panel/releases",
        "https://github.com@attacker.invalid/zhu-hailin/dji4g-gen1-panel/releases",
        "https://github.com:444/zhu-hailin/dji4g-gen1-panel/releases",
        "https://github.com/zhu-hailin/dji4g-gen1-panel/releases/../other",
        "file:///C:/a.txt",
        "https://github.com/other/project/releases/tag/v1",
    ] {
        assert!(!is_allowed_release_url(bad));
    }
}

#[test]
fn update_check_is_read_only_and_flags_prerelease() {
    use crate::bridge::commands::check_update;
    use crate::view::UpdateDto;
    // check_update only reads a public API; do not run it in automated tests.
    let _ = check_update as fn() -> Result<UpdateDto, Value>;
    use crate::bridge::commands::{PublicRelease, update_from_release};
    let newer = update_from_release(
        "1.18.0",
        PublicRelease {
            tag_name: Some("v1.19.0".into()),
            html_url: Some(
                "https://github.com/zhu-hailin/dji4g-gen1-panel/releases/tag/v1.19.0".into(),
            ),
            published_at: None,
            body: None,
            draft: Some(false),
            prerelease: Some(false),
        },
    );
    assert!(
        newer.available
            && newer.latest_version.as_deref() == Some("1.19.0")
            && !newer.auto_install
            && !newer.signature_verified
    );
    let same = update_from_release(
        "1.18.0",
        PublicRelease {
            tag_name: Some("v1.18.0".into()),
            html_url: None,
            published_at: None,
            body: None,
            draft: Some(false),
            prerelease: Some(false),
        },
    );
    assert!(!same.available && same.status == "up_to_date");
    let pre = update_from_release(
        "1.18.0",
        PublicRelease {
            tag_name: Some("v1.20.0".into()),
            html_url: None,
            published_at: None,
            body: None,
            draft: Some(false),
            prerelease: Some(true),
        },
    );
    assert!(!pre.available && pre.status == "error");
    let untrusted = update_from_release(
        "1.18.0",
        PublicRelease {
            tag_name: Some("v1.19.0".into()),
            html_url: Some("https://attacker.invalid/setup.exe".into()),
            published_at: None,
            body: None,
            draft: Some(false),
            prerelease: Some(false),
        },
    );
    assert!(
        untrusted
            .release_url
            .as_deref()
            .unwrap()
            .starts_with("https://github.com/zhu-hailin/dji4g-gen1-panel/releases/tag/")
    );
    assert_eq!(
        serde_json::to_value(UpdateDto {
            current_version: "1".into(),
            latest_version: Some("2".into()),
            available: true,
            status: "update_available",
            release_url: None,
            published_at: None,
            notes: None,
            message: None,
            signature_verified: false,
            auto_install: false
        })
        .unwrap()["auto_install"],
        false
    );
}
