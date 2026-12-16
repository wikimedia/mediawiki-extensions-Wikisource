'use strict';

const { defineConfig, globalIgnores } = require( 'eslint/config' );
const wikimedia = require( 'eslint-config-wikimedia/flat' );

module.exports = defineConfig( [
	globalIgnores( [
		// Build
		'vendor/',

		// Language files written automatically by TranslateWiki
		'**/i18n/**/*.json',
		'!**/i18n/**/en.json',
		'!**/i18n/**/qqq.json'
	] ),

	// Gruntfile.js, etc.
	{
		ignores: [ 'modules/**' ],
		extends: [ wikimedia( 'server' ) ]
	},

	// Code which runs in MediaWiki
	{
		files: [ 'modules/**' ],
		extends: [ wikimedia( 'client', 'jquery', 'mediawiki' ) ],
		languageOptions: {
			globals: {
				ve: 'readonly'
			}
		},
		rules: {
			'jsdoc/no-undefined-types': [ 'warn', { definedTypes: [ 'OcrTool' ] } ],
			'mediawiki/no-unlabeled-buttonwidget': 'error',
			'no-console': 'warn',
			'no-jquery/no-done-fail': 'warn',
			'no-jquery/no-global-selector': 'warn',
			'no-jquery/no-slide': 'warn'
		}
	}
] );
