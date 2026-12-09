import { redirect } from "next/navigation";

// 入口（ホーム）は音声 BI（2026-12-10。それまでは実行記録の一覧）。
// ログイン後の戻り先（callbackURL "/"）と、上のバーのアプリ名のリンクもここを通る
export default function HomePage() {
  redirect("/voice");
}
