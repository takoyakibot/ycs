<?php

namespace App\Http\Controllers;

use Illuminate\Support\Facades\File;
use League\CommonMark\CommonMarkConverter;
use League\CommonMark\Extension\ExternalLink\ExternalLinkExtension;

class MarkdownController extends Controller
{
    public function show()
    {
        $terms = $this->markdownToHtml('lang/ja/terms.md');
        $privacyPolicy = $this->markdownToHtml('lang/ja/privacyPolicy.md');

        // ビューに渡して表示
        return view('legal.markdown', ['terms' => $terms, 'privacyPolicy' => $privacyPolicy]);
    }

    public function extensionPrivacy()
    {
        $privacyPolicy = $this->markdownToHtml('lang/ja/extensionPrivacyPolicy.md');

        return view('legal.extension-privacy', ['privacyPolicy' => $privacyPolicy]);
    }

    private function markdownToHtml($path)
    {
        $filePath = resource_path($path);

        // ファイルの存在確認
        if (! File::exists($filePath)) {
            abort(404, 'Markdown file not found.');
        }

        // Markdownファイルの読み込み
        $markdownContent = File::get($filePath);

        // MarkdownをHTMLに変換
        // 外部サイトへのリンクは新規タブで開く（サイト内リンクは同じタブのまま）
        $converter = new CommonMarkConverter([
            'html_input' => 'strip',
            'external_link' => [
                'internal_hosts' => 'ycs.alpacasandbag.jp', // Markdown内のサイト内リンクは本番URLで書いている
                'open_in_new_window' => true,
            ],
        ]);
        $converter->getEnvironment()->addExtension(new ExternalLinkExtension);

        return $converter->convertToHtml($markdownContent);
    }
}
