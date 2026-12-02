<?php

namespace MediaWiki\Extension\Wikisource\HookHandler;

use MediaWiki\Config\Config;
use MediaWiki\Extension\Wikisource\WsExport;
use MediaWiki\Language\Language;
use MediaWiki\MainConfigNames;
use MediaWiki\Page\Article;
use MediaWiki\Page\Hook\ArticleViewHeaderHook;
use MediaWiki\Page\PageProps;
use MediaWiki\Parser\ParserOutput;
use MediaWiki\Registration\ExtensionRegistry;
use OOUI\ButtonWidget;

class ArticleViewHeaderHandler implements ArticleViewHeaderHook {

	/** @var WsExport */
	private $wsExport;

	/** @var int[] */
	private $allowNamespaces;

	/**
	 * @param Config $config
	 * @param Language $contentLanguage
	 * @param PageProps $pageProps
	 */
	public function __construct(
		Config $config,
		Language $contentLanguage,
		private readonly PageProps $pageProps,
	) {
		$this->wsExport = new WsExport(
			$contentLanguage,
			$config->get( 'WikisourceWsExportUrl' ),
			$config->get( MainConfigNames::ServerName )
		);

		if ( ExtensionRegistry::getInstance()->isLoaded( 'ProofreadPage' ) ) {
			$this->allowNamespaces = $config->get( 'ProofreadPageBookNamespaces' );
		} else {
			// We should not be here since Wikisource is supposed to be loaded with ProofreadPage,
			// but just in case we default to only main namespace.
			$this->allowNamespaces = [ NS_MAIN ];
		}
	}

	/**
	 * @param Article $article
	 * @param bool|ParserOutput &$outputDone
	 * @param bool &$pcache
	 * @return bool|void
	 */
	public function onArticleViewHeader( $article, &$outputDone, &$pcache ) {
		// Only show on pages that exist (and not the mainpage or a disambiguation page).
		// and are allowed to host books as (based on a
		// per-wiki configuration variable, $wgProofreadPageBookNamespaces).
		if ( !$article->getTitle()->inNamespaces( $this->allowNamespaces )
			|| !$article->getTitle()->exists()
			|| $article->getTitle()->isMainPage()
			|| $this->pageProps->getProperties( $article->getTitle(), 'disambiguation' )
		) {
			return;
		}

		$out = $article->getContext()->getOutput();
		$out->enableOOUI();
		$button = new ButtonWidget( [
			'href' => $this->wsExport->getExportUrl( $article->getTitle(), 'epub' ),
			'label' => $article->getContext()->msg( 'wikisource-download-button' )->text(),
			'title' => $article->getContext()->msg( 'wikisource-download-epub-tooltip' )->text(),
			'flags' => [ 'primary', 'progressive' ],
			'classes' => [ 'ext-wikisource-download-button' ],
			'infusable' => true,
			'data' => [ 'wsExportUrl' => $this->wsExport->getBaseUrl() ],
		] );
		$out->addModules( [ 'ext.wikisource.download' ] );
		$out->addModuleStyles( 'ext.wikisource.icons' );
		// @HACK: Add a tilde to force sorting towards the end of the indicator list,
		// because there's no way to set the indicators' order.
		// Its ID ends up as #mw-indicator-.7Eext-wikisource-download
		$out->setIndicators( [ '~ext-wikisource-download' => $button->toString() ] );
	}
}
