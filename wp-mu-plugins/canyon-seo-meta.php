<?php
/**
 * Canyon Exteriors: expose SEO plugin meta to the REST API.
 *
 * Yoast and Rank Math register their title, meta description and focus keyword
 * as post meta WITHOUT show_in_rest. Sending those keys over REST returns
 * 200 OK and writes nothing, silently. This registers them properly so they can
 * be set from Claude Code via wp_update_content.
 *
 * Yoast also does not fall back to the post excerpt for the meta description.
 * Without either this file or a %%excerpt%% template in Search Appearance, a
 * post renders no <meta name="description"> tag at all. See docs/SEO.md.
 *
 * INSTALL
 *   Upload to: wp-content/mu-plugins/canyon-seo-meta.php
 *   Create the mu-plugins directory if it does not exist. Files there load
 *   automatically. There is no activation step and no Plugins-screen entry,
 *   and it survives theme and plugin changes.
 *
 * VERIFY
 *   GET wp-json/wp/v2/posts/2636 and confirm _yoast_wpseo_metadesc appears
 *   in the "meta" object. If the key is absent, the file is not loading.
 *
 * SECURITY
 *   auth_callback restricts writes to users who can already edit the post, so
 *   this grants no capability that the Application Password did not already
 *   carry. It exposes the keys, it does not widen who may set them.
 */

add_action('init', function () {
    $keys = [
        '_yoast_wpseo_title',
        '_yoast_wpseo_metadesc',
        '_yoast_wpseo_focuskw',
        'rank_math_title',
        'rank_math_description',
        'rank_math_focus_keyword',
    ];

    foreach (['post', 'page'] as $type) {
        foreach ($keys as $key) {
            register_post_meta($type, $key, [
                'type'          => 'string',
                'single'        => true,
                'show_in_rest'  => true,
                'auth_callback' => function ($allowed, $meta_key, $post_id) {
                    return current_user_can('edit_post', $post_id);
                },
            ]);
        }
    }
});
