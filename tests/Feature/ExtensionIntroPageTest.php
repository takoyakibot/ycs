<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class ExtensionIntroPageTest extends TestCase
{
    use RefreshDatabase;

    private const STORE_URL = 'https://chromewebstore.google.com/detail/nefjoglljdjfkepngicpkpkebjjnkend';

    public function test_guest_can_view_extension_intro_page(): void
    {
        $response = $this->get('/extension');

        $response->assertOk();
        $response->assertViewIs('extension.intro');
        $response->assertSee('歌枠タイムスタンプ検出');
    }

    public function test_page_links_to_store_in_new_tab(): void
    {
        $response = $this->get(route('extension.intro'));

        $response->assertSee('href="'.self::STORE_URL.'" target="_blank" rel="noopener noreferrer"', false);
    }

    public function test_page_links_to_extension_privacy_policy(): void
    {
        $response = $this->get(route('extension.intro'));

        $response->assertSee('href="'.route('extension.privacy').'"', false);
    }

    public function test_page_shows_screenshots(): void
    {
        $response = $this->get(route('extension.intro'));

        foreach ([1, 2, 3] as $i) {
            $response->assertSee(asset("images/extension/screenshot-{$i}.webp"), false);
            $this->assertFileExists(public_path("images/extension/screenshot-{$i}.webp"));
        }
    }

    public function test_header_has_extension_link_for_guest(): void
    {
        $response = $this->get(route('channels.index'));

        $response->assertOk();
        // PC表示のnav-linkとスマホのハンバーガーメニューの2か所
        $this->assertSame(2, substr_count($response->getContent(), 'href="'.route('extension.intro').'"'));
    }

    public function test_header_has_extension_link_for_authenticated_user(): void
    {
        $user = User::factory()->create();

        $response = $this->actingAs($user)->get(route('extension.intro'));

        $response->assertOk();
        $this->assertSame(2, substr_count($response->getContent(), 'href="'.route('extension.intro').'"'));
    }
}
