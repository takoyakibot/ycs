<?php

namespace Tests\Feature;

use Illuminate\Foundation\Testing\RefreshDatabase;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class MarkdownExternalLinkTest extends TestCase
{
    use RefreshDatabase;

    /**
     * @return array<string, array{string}>
     */
    public static function pages(): array
    {
        return [
            '利用規約・プライバシーポリシー' => ['markdown.show'],
            '拡張機能のプライバシーポリシー' => ['extension.privacy'],
        ];
    }

    #[DataProvider('pages')]
    public function test_external_links_open_in_new_tab(string $routeName): void
    {
        $html = $this->get(route($routeName))->assertOk()->getContent();

        preg_match_all('/<a [^>]*href="https:\/\/(?:www\.youtube|policies\.google|security\.google|www\.spotify)\.com[^>]*>/', $html, $matches);

        $this->assertNotEmpty($matches[0]);
        foreach ($matches[0] as $link) {
            $this->assertStringContainsString('target="_blank"', $link);
            $this->assertStringContainsString('noopener', $link);
        }
    }

    public function test_site_links_stay_in_same_tab(): void
    {
        $html = $this->get(route('extension.privacy'))->assertOk()->getContent();

        preg_match_all('/<a [^>]*href="https:\/\/ycs\.alpacasandbag\.jp[^>]*>/', $html, $matches);

        $this->assertNotEmpty($matches[0]);
        foreach ($matches[0] as $link) {
            $this->assertStringNotContainsString('target=', $link);
        }
    }
}
