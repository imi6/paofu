'use strict';

// Select pk and extra under their original column names. Each callback returns
// the context string passed to field-vault's seal/open, not the envelope header.
const vaultTables = [
  {
    table: 'settlement_vault',
    pk: 'member_id',
    extra: [],
    columns: {
      details_box: row => JSON.stringify(['settlement', row.member_id, 'details']),
      alipay_box: row => JSON.stringify(['settlement', row.member_id, 'alipay']),
      wechat_box: row => JSON.stringify(['settlement', row.member_id, 'wechat']),
    },
  },
  {
    table: 'member_mfa',
    pk: 'member_id',
    extra: [],
    columns: {
      secret_box: row => JSON.stringify(['member-mfa', row.member_id]),
    },
  },
  {
    table: 'billing_receipt_vault',
    pk: 'bill_id',
    // Only billing_records supplies member_id. Keep orphaned receipts visible.
    join: 'LEFT JOIN billing_records ON billing_records.id = bill_id',
    extra: ['member_id'],
    columns: {
      receipt_box: row => {
        if (row.member_id == null) throw new Error('Missing billing_records.member_id for vault receipt');
        return JSON.stringify(['billing', row.member_id, row.bill_id, 'receipt']);
      },
    },
  },
  {
    table: 'usage_meters',
    pk: 'id',
    extra: [],
    columns: {
      account_box: row => JSON.stringify(['usage-account', row.id]),
    },
  },
  {
    table: 'admin_security_settings',
    pk: 'id',
    extra: [],
    columns: {
      turnstile_secret_box: () => 'admin-security:turnstile',
      admin_totp_secret_box: () => 'admin-security:totp',
    },
  },
  {
    table: 'runtime_settings',
    pk: 'id',
    extra: [],
    columns: {
      telegram_webhook_secret_box: () => 'runtime-settings:telegram-webhook-secret',
      telegram_notify_token_box: () => 'runtime-settings:telegram-notify-token',
      agentdata_supplier_token_box: () => 'runtime-settings:agentdata-supplier-token',
    },
  },
  {
    table: 'yescaptcha_settings',
    pk: 'id',
    extra: [],
    columns: {
      client_key_box: () => 'yescaptcha-settings:client-key',
      proxy_box: () => 'yescaptcha-settings:proxy',
    },
  },
  {
    table: 'member_emails',
    pk: 'member_id',
    extra: ['email_hash'],
    columns: {
      email_cipher: row => JSON.stringify(['member-email', row.member_id, row.email_hash]),
    },
  },
  {
    table: 'member_query_snapshots',
    pk: 'id',
    extra: ['member_id', 'provider'],
    columns: {
      snapshot_box: row => JSON.stringify(['member-query', row.id, row.member_id, row.provider]),
    },
  },
  {
    table: 'apihub_suppliers',
    pk: 'account_hash',
    extra: [],
    columns: {
      username_box: row => JSON.stringify(['apihub-supplier-username', row.account_hash]),
      summary_box: row => JSON.stringify(['apihub-supplier-summary', row.account_hash]),
    },
  },
  {
    table: 'station_binding_snapshots',
    pk: 'binding_id',
    extra: ['member_id', 'station_id'],
    columns: {
      snapshot_box: row => JSON.stringify(['station-binding-snapshot', row.binding_id, row.member_id, row.station_id]),
    },
  },
  {
    table: 'station_bindings',
    pk: 'id',
    extra: ['member_id', 'station_id'],
    columns: {
      account_box: row => JSON.stringify(['station-binding', row.id, row.member_id, row.station_id]),
    },
  },

  {
    table: 'station_binding_secrets',
    pk: 'binding_id',
    extra: [],
    columns: {
      password_box: row => JSON.stringify(['station-binding-password', row.binding_id]),
    },
  },
  {
    table: 'inventory_auto_provision_jobs',
    pk: 'id',
    extra: ['station_id'],
    columns: {
      credential_box: row => JSON.stringify(['inventory-auto-provision-job', row.id, row.station_id]),
    },
  },
  {
    table: 'inventory_apihub_auto_provision_jobs',
    pk: 'id',
    extra: ['station_id'],
    columns: {
      credential_box: row => JSON.stringify(['inventory-apihub-auto-provision-job', row.id, row.station_id]),
    },
  },
  {
    table: 'inventory_kangaroo_auto_provision_jobs',
    pk: 'id',
    extra: ['station_id'],
    columns: {
      credential_box: row => JSON.stringify(['inventory-kangaroo-auto-provision-job', row.id, row.station_id]),
    },
  },
  {
    table: 'inventory_supper_auto_provision_jobs',
    pk: 'id',
    extra: ['station_id'],
    columns: {
      credential_box: row => JSON.stringify(['inventory-supper-auto-provision-job', row.id, row.station_id]),
    },
  },
  {
    table: 'inventory_tmd_auto_provision_jobs',
    pk: 'id',
    extra: ['station_id'],
    columns: {
      credential_box: row => JSON.stringify(['inventory-tmd-auto-provision-job', row.id, row.station_id]),
    },
  },
  {
    table: 'inventory_nonoapi_auto_provision_jobs',
    pk: 'id',
    extra: ['station_id'],
    columns: {
      credential_box: row => JSON.stringify(['inventory-nonoapi-auto-provision-job', row.id, row.station_id]),
    },
  },
  {
    table: 'inventory_bykey_auto_provision_jobs',
    pk: 'id',
    extra: ['station_id'],
    columns: {
      credential_box: row => JSON.stringify(['inventory-bykey-auto-provision-job', row.id, row.station_id]),
    },
  },
  {
    table: 'inventory_hotkey_auto_provision_jobs',
    pk: 'id',
    extra: ['station_id'],
    columns: {
      credential_box: row => JSON.stringify(['inventory-hotkey-auto-provision-job', row.id, row.station_id]),
    },
  },
  {
    table: 'inventory_oai_auto_provision_jobs',
    pk: 'id',
    extra: ['station_id'],
    columns: {
      credential_box: row => JSON.stringify(['inventory-oai-auto-provision-job', row.id, row.station_id]),
    },
  },
  {
    table: 'inventory_8088_auto_provision_jobs',
    pk: 'id',
    extra: ['station_id'],
    columns: {
      credential_box: row => JSON.stringify(['inventory-8088-auto-provision-job', row.id, row.station_id]),
    },
  },
  {
    table: 'inventory_xlink_auto_provision_jobs',
    pk: 'id',
    extra: ['station_id'],
    columns: {
      credential_box: row => JSON.stringify(['inventory-xlink-auto-provision-job', row.id, row.station_id]),
    },
  },
  {
    table: 'inventory_lk999_auto_provision_jobs',
    pk: 'id',
    extra: ['station_id'],
    columns: {
      credential_box: row => JSON.stringify(['inventory-lk999-auto-provision-job', row.id, row.station_id]),
    },
  },
  {
    table: 'inventory_seat_credentials',
    pk: 'seat_id',
    extra: ['station_id'],
    columns: {
      credential_box: row => JSON.stringify(['inventory-seat-credential', String(row.seat_id), row.station_id]),
    },
  },
  {
    table: 'member_withdrawal_accounts',
    pk: 'request_id',
    extra: ['member_id'],
    columns: {
      account_box: row => JSON.stringify(['withdrawal-account', row.request_id, row.member_id]),
    },
  },
  {
    table: 'member_withdrawal_payouts',
    pk: 'request_id',
    extra: ['member_id'],
    columns: {
      details_box: row => JSON.stringify(['withdrawal', row.request_id, 'payout']),
      qr_box: row => JSON.stringify(['withdrawal', row.request_id, 'qr']),
    },
  },
  {
    table: 'admin_apihub_credentials',
    pk: 'id',
    extra: [],
    columns: {
      username_box: () => 'admin-apihub-credentials:username',
      password_box: () => 'admin-apihub-credentials:password',
    },
  },
  {
    table: 'apihub_guard_cookie',
    pk: 'id',
    extra: [],
    columns: {
      cookie_box: () => 'apihub-guard-cookie:cookie',
    },
  },
  {
    table: 'admin_supplier_credentials',
    pk: 'provider',
    extra: [],
    columns: {
      username_box: row => JSON.stringify(['admin-supplier-credentials', row.provider, 'username']),
      password_box: row => JSON.stringify(['admin-supplier-credentials', row.provider, 'password']),
    },
  },
  {
    table: 'admin_supplier_snapshots',
    pk: 'provider',
    extra: [],
    columns: {
      snapshot_box: row => JSON.stringify(['admin-supplier-snapshot', row.provider]),
    },
  },
  {
    table: 'admin_supplier_account_snapshots',
    pk: 'account_hash',
    extra: ['provider'],
    columns: {
      username_box: row => JSON.stringify(['admin-supplier-account-username', row.account_hash]),
      snapshot_box: row => JSON.stringify(['admin-supplier-snapshot', row.provider]),
    },
  },
  {
    table: 'apihub_supplier_accounts',
    pk: 'id',
    extra: ['master_hash', 'account_hash'],
    columns: {
      username_box: row => JSON.stringify(['apihub-supplier-username', row.account_hash]),
      summary_box: row => JSON.stringify(['apihub-supplier-summary', row.account_hash]),
    },
  },
];

module.exports = { vaultTables };
