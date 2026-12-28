<?php

/*
 * config/local.php の unsubscribe_message・resubscribe_message（設定 > メール設定 の「Unsubscribed confirmation message」
 * 「Resubscribed confirmation message」と同じ項目）を日本語の文にする。
 * メールの配信停止のリンクと、再開のリンク（{resubscribe_url}）を開いた後の画面に出る文で、未設定だと上流の既定の英語が出る
 * （EmailBundle/Controller/PublicController.php の unsubscribeAction・resubscribeAction。|EMAIL| と |URL|〈停止の文では再開の URL、
 * 再開の文では停止の URL〉が置き換わる）。
 * ローカル開発用。本番は画面で設定する（setup/prod/index.mjs の confirmationMessageSteps）。
 *
 *   MAUTIC_UNSUBSCRIBE_MESSAGE   必須。HTML の文（正本は setup/index.mjs の UNSUBSCRIBE_MESSAGE）
 *   MAUTIC_RESUBSCRIBE_MESSAGE   必須。HTML の文（正本は setup/index.mjs の RESUBSCRIBE_MESSAGE）
 *
 * 既に同じ文なら何もしない（冪等）。変えたときだけ "changed"、変えなかったときは "unchanged" を出す。
 * 書いた後は Symfony のコンテナのキャッシュ（var/cache）を捨てないと反映されない（呼び出し側で行う）。
 */

$root       = dirname(__DIR__);
$configFile = $root.'/config/local.php';
if (!is_file($configFile)) {
    fwrite(STDERR, "config/local.php がありません。先に mautic:install を実行してください。\n");
    exit(1);
}

$messages = [];
foreach (['unsubscribe_message' => 'MAUTIC_UNSUBSCRIBE_MESSAGE', 'resubscribe_message' => 'MAUTIC_RESUBSCRIBE_MESSAGE'] as $key => $env) {
    $message = trim((string) getenv($env));
    if ('' === $message) {
        fwrite(STDERR, "$env が空です\n");
        exit(1);
    }
    if (str_contains($message, '%')) {
        // Symfony のパラメーターでは % が参照の記号になる（エスケープの扱いを持ち込まないよう、使わせない）
        fwrite(STDERR, "$env に % は使えません\n");
        exit(1);
    }
    $messages[$key] = $message;
}

$parameters = [];
require $configFile;

if (array_intersect_key($parameters, $messages) == $messages) {
    echo "unchanged\n";
    exit(0);
}
$parameters = array_replace($parameters, $messages);

// queue-webhooks.php と同じ形で書き戻す
$lines = [];
foreach ($parameters as $key => $value) {
    $lines[] = "\t".var_export($key, true).' => '.var_export($value, true).',';
}

$tmp = $configFile.'.tmp';
file_put_contents($tmp, "<?php\n\$parameters = array(\n".implode("\n", $lines)."\n);\n");
rename($tmp, $configFile);

echo "changed\n";
