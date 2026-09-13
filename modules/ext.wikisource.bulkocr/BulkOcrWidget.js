/**
 * Number of pages whose image data is requested per API call.
 *
 * Requesting a whole index in one call times out on large works, so image data
 * is fetched in batches. See T436941.
 *
 * @type {number}
 */
const IMAGE_FETCH_BATCH_SIZE = 10;

/**
 * Preference key used to remember the chosen engine and languages between runs.
 *
 * Bulk OCR keeps its own key rather than sharing the single-page OCR's
 * wikisource-ocr preference, so that changing settings here does not change
 * the editing tool's settings. See T394130.
 *
 * @type {string}
 */
const PREF_KEY = 'wikisource-bulkocr';

class BulkOcrWidget {
	constructor( pagelistContainer ) {
		// Create the Bulk OCR button, Warning message, and UI Container
		const bulkOcrButton = new OO.ui.ButtonWidget( {
			icon: 'bulk-ocr',
			label: mw.msg( 'wikisource-bulkocr-button' ),
			classes: [ 'ext-wikisource-bulkocr-button' ]
		} );
		bulkOcrButton.$icon.addClass( 'ext-wikisource-icon-bulk-ocr' );

		const warningMessage = new OO.ui.MessageWidget( {
			type: 'warning',
			label: mw.msg( 'wikisource-bulkocr-active-development-warning' ),
			classes: [ 'ext-wikisource-bulkocr-warning' ]
		} );
		const container = document.createElement( 'div' );
		container.className = 'ext-wikisource-bulkocr-container';
		container.appendChild( bulkOcrButton.$element[ 0 ] );
		container.appendChild( warningMessage.$element[ 0 ] );
		bulkOcrButton.on( 'click', () => {
			this.executeBulkOcr();
		} );

		this.bulkOcrButton = bulkOcrButton;
		this.warningMessage = warningMessage;
		this.container = container;
		this.pagelistContainer = pagelistContainer;

		// Initialize state variables
		this.ocrDictionary = {}; // Maps page titles to OCR text
		this.loadConfig();
		this.mwApi = new mw.Api();

		// Create shared notification element
		this.progressNotificationElement = document.createElement( 'div' );
		this.progressNotificationId = null;

		// Set up event emitter
		this.$events = $( {} );
	}

	/**
	 * Load the saved engine and languages, falling back to defaults.
	 */
	loadConfig() {
		let config = {};
		try {
			config = JSON.parse( mw.user.options.get( PREF_KEY ) ) || {};
		} catch ( e ) {
			config = {};
		}
		this.selectedEngine = config.engine || 'google';
		this.selectedLangs = config.langs || [ 'eng' ];
	}

	/**
	 * Save the chosen engine and languages so they are used again next time.
	 */
	saveConfig() {
		const stringifiedConfig = JSON.stringify( {
			engine: this.selectedEngine,
			langs: this.selectedLangs
		} );
		mw.user.options.set( PREF_KEY, stringifiedConfig );
		this.mwApi.saveOption( PREF_KEY, stringifiedConfig );
	}

	/**
	 * Execute the bulk OCR process for untranscribed pages in the current Index namespace
	 * 1. Finds untranscribed pages in the current Index namespace
	 * 2. Retrieves images for those pages
	 * 3. Processes OCR on the images in batches
	 * 4. Saves the OCR results to the pages in batches
	 * 5. Refreshes the page when complete
	 */
	executeBulkOcr() {
		// Get the current Index URL title
		const title = mw.config.get( 'wgPageName' );
		if ( !title ) {
			return;
		}

		// Reset OCR dictionary
		this.ocrDictionary = {};

		// Reset event handlers
		this.$events.off( 'ocr-pages-found ocr-images-loaded ocr-complete update-pages-complete' );

		// Handle when untranscribed pages are found
		this.$events.on( 'ocr-pages-found', ( e, indexTitle, titlesArray ) => {
			this.feedbackDialog.startProcessing( titlesArray.length );
			this.getImagesForPages( titlesArray );
		} );

		// Handle when images are loaded
		// Keep a reference so the feedback dialog can show images alongside OCR text.
		this.$events.on( 'ocr-images-loaded', ( e, pageImageMap ) => {
			this.pageImageMap = pageImageMap;
			// Process OCR in batches of 10
			this.processBatchedOcr( pageImageMap, 10 )
				.then( () => {
					this.$events.trigger( 'ocr-complete' );
				} );
		} );

		// Handle when OCR processing is complete
		// Pages have already streamed in finish up (hide progress, enable Approve).
		this.$events.on( 'ocr-complete', () => {
			if ( this.feedbackDialog ) {
				this.feedbackDialog.finishProcessing();
			}
		} );

		// Handle when page updates are complete
		this.$events.on( 'update-pages-complete', () => {
			this.progressNotificationElement.textContent = mw.msg( 'wikisource-bulkocr-success-message' );

			this.progressNotificationId = mw.notify( $( this.progressNotificationElement ), {
				autoHide: true,
				autoHideSeconds: 30,
				type: 'success',
				tag: 'bulk-ocr-progress'
			} );

		} );
		// Open the dialog on the engine selection panel. The pages are only
		// looked up once the user has chosen an engine and clicked Proceed.
		this.openFeedbackDialog( title );
	}

	/**
	 * Get UnTranscribed pages from Current Index namespace
	 *
	 * @param {string} indexTitle - The title of the index page
	 * @return {jQuery.Promise} - Promise resolving to array of untranscribed page titles
	 */
	// eslint-disable-next-line no-unused-vars
	getUnTranscribedPagesInIndex( indexTitle ) {
		const unTranscribedPages = [];
		if ( this.pagelistContainer ) {
			const pageLinks = this.pagelistContainer.querySelectorAll( 'a.prp-index-pagelist-page.new' );
			pageLinks.forEach( ( pageLink ) => {
				const titleParam = this.getTitleParamFromLink( pageLink );
				if ( titleParam ) {
					const titleObj = mw.Title.newFromText( titleParam );
					if ( titleObj && !unTranscribedPages.includes( titleObj.getPrefixedText() ) ) {
						unTranscribedPages.push( titleObj.getPrefixedText() );
					}
				}
			} );
		}

		return $.Deferred().resolve( unTranscribedPages ).promise();
	}

	/**
	 * Get images for pages in the index.
	 *
	 * Requests image data only for the pages that need OCR in batches of
	 * IMAGE_FETCH_BATCH_SIZE rather than for every page in the index.
	 * Requesting the whole index in a single call times out on large works.
	 * See T436941.
	 *
	 * Batches are requested one after another rather than in parallel to avoid
	 * issuing many concurrent thumbnail requests.
	 *
	 * @param {Array} titlesArray - Array of page titles to get images for
	 */
	getImagesForPages( titlesArray ) {
		const pageImageMap = {};

		const fetchBatch = ( startIndex ) => {
			const batch = titlesArray.slice( startIndex, startIndex + IMAGE_FETCH_BATCH_SIZE );

			// All batches are done so pass the images to OCR.
			if ( batch.length === 0 ) {
				this.$events.trigger( 'ocr-images-loaded', [ pageImageMap ] );
				return;
			}

			this.mwApi.get( {
				action: 'query',
				prop: 'imageforpage',
				titles: batch.join( '|' ),
				formatversion: 2,
				prppifpprop: 'filename|size|fullsize|responsiveimages'
			} ).done( ( imgResponse ) => {
				if ( imgResponse.query && imgResponse.query.pages ) {
					imgResponse.query.pages.forEach( ( page ) => {
						const thumbnail = page.imagesforpage && page.imagesforpage.thumbnail;
						if ( thumbnail ) {
							pageImageMap[ page.title ] = thumbnail;
						}
					} );
				}
				fetchBatch( startIndex + IMAGE_FETCH_BATCH_SIZE );
			} ).fail( ( xhr, status, error ) => {
				// Stop if a request fails to avoid missing pages.
				mw.log.error( 'Image data fetch failed:', error );
				if ( this.feedbackDialog ) {
					this.feedbackDialog.showError( mw.msg( 'wikisource-bulkocr-fetch-images-failed' ) );
				} else {
					mw.notify( mw.msg( 'wikisource-bulkocr-fetch-images-failed' ), { type: 'error' } );
				}
			} );
		};

		fetchBatch( 0 );
	}

	/**
	 * Process OCR for a single page
	 *
	 * @param {string} pageTitle - The title of the page
	 * @param {string} thumbnail - The thumbnail URL for the page
	 * @return {jQuery.Promise} - Promise resolving to the OCR text or null if failed
	 */
	processOcrForPage( pageTitle, thumbnail ) {
		const deferred = $.Deferred();
		const toolUrl = mw.config.get( 'WikisourceOcrUrl' );
		// Convert relative URLs to absolute URLs
		const imageUrl = thumbnail.startsWith( '/' ) && !thumbnail.startsWith( '//' ) ?
			mw.config.get( 'wgServer' ) + thumbnail :
			thumbnail;

		const langParams = this.selectedLangs
			.map( ( lang ) => `&langs%5B%5D=${ encodeURIComponent( lang ) }` )
			.join( '' );
		const ocrApiUrl = `${ toolUrl }/api?engine=${ this.selectedEngine }&image=${ encodeURIComponent( imageUrl ) }${ langParams }`;

		$.ajax( {
			url: ocrApiUrl,
			dataType: 'json',
			success: ( ocrResponse ) => {
				if ( ocrResponse.text ) {
					deferred.resolve( ocrResponse.text );
				} else {
					deferred.resolve( null );
				}
			},
			error: ( xhr, status, error ) => {
				mw.notify( `Failed to process OCR for ${ pageTitle }`, { type: 'error' } );
				mw.log.error( `OCR failed for ${ pageTitle }:`, error );
				deferred.reject( error );
			}
		} );

		return deferred.promise();
	}

	/**
	 * Process OCR for pages in batches
	 *
	 * @param {Object} pageImageMap - Map of page titles to thumbnail URLs
	 * @param {number} batchSize - Number of requests to process in each batch
	 * @return {jQuery.Promise} - Promise resolving when all batches are complete
	 */
	processBatchedOcr( pageImageMap, batchSize = 10 ) {
		const deferred = $.Deferred();
		const entries = Object.entries( pageImageMap );
		const totalPages = entries.length;
		let processedCount = 0;

		const processBatch = ( startIndex ) => {
			const batch = entries.slice( startIndex, startIndex + batchSize );
			if ( batch.length === 0 ) {
				deferred.resolve();
				return;
			}

			const batchPromises = batch.map(
				( [ pageTitle, thumbnail ] ) => this.processOcrForPage( pageTitle, thumbnail )
					.then( ( ocrText ) => {
						processedCount++;
						// Update the dialog's progress label so it counts up.
						if ( this.feedbackDialog ) {
							// Count up the dialog's progress label.
							this.feedbackDialog.updateProgress( processedCount, totalPages );
							// Stream this page into the dialog as soon as its OCR is ready.
							if ( ocrText ) {
								this.feedbackDialog.addPage( pageTitle, ocrText, thumbnail );
							}
						}

						if ( ocrText ) {
							this.ocrDictionary[ pageTitle ] = ocrText;
						}
						return ocrText;
					} )
			);

			$.when.apply( $, batchPromises )
				.always( () => {
					// Process next batch after a short delay to avoid rate limiting
					setTimeout( () => {
						processBatch( startIndex + batchSize );
					}, 1000 );
				} );
		};

		// Start processing the first batch
		processBatch( 0 );

		return deferred.promise();
	}

	/**
	 * Open the dialog on the engine selection panel. Choosing an engine and
	 * clicking Proceed starts the page lookup and OCR. See T394130, T433174.
	 *
	 * @param {string} indexTitle Title of the Index page being processed
	 */
	openFeedbackDialog( indexTitle ) {
		const BulkOcrFeedbackDialog = require( './BulkOcrFeedbackDialog.js' );
		this.feedbackDialog = new BulkOcrFeedbackDialog( {
			engine: this.selectedEngine,
			selectedModels: this.selectedLangs,
			onProceed: ( engine, langs ) => this.onProceed( indexTitle, engine, langs ),
			onApprove: () => this.saveOcrResults()
		} );

		OO.ui.getWindowManager().addWindows( [ this.feedbackDialog ] );
		OO.ui.getWindowManager().openWindow( this.feedbackDialog );
	}

	/**
	 * Start the OCR run with the engine and languages the user chose.
	 *
	 * The choice is saved so it is used again the next time Bulk OCR runs.
	 *
	 * @param {string} indexTitle Title of the Index page being processed
	 * @param {string} engine Chosen OCR engine
	 * @param {string[]} langs Chosen languages, or the single Transkribus model
	 */
	onProceed( indexTitle, engine, langs ) {
		this.selectedEngine = engine;
		this.selectedLangs = langs;
		this.saveConfig();

		this.getUnTranscribedPagesInIndex( indexTitle )
			.then( ( titlesArray ) => {
				if ( titlesArray.length === 0 ) {
					this.feedbackDialog.showError( mw.msg( 'wikisource-bulkocr-no-pages-found' ) );
					return;
				}
				this.$events.trigger( 'ocr-pages-found', [ indexTitle, titlesArray ] );
			} );
	}

	/**
	 * Save OCR results to pages in batches
	 *
	 * Resolves when every page saves successfully and rejects with the list of
	 * failed page the feedback dialog can stay open and show the error inside
	 * it. A retry only re-attempts pages that have not yet saved.
	 *
	 * @param {number} batchSize - Number of saves to process in each batch
	 * @return {jQuery.Promise} Resolves on full success rejects with an array
	 *   of failed page titles if any page fails to save.
	 */
	saveOcrResults( batchSize = 10 ) {
		// Track pages saved across attempts so a retry only re-attempts pages
		// that still failed, not ones already saved which would fail under createonly.
		if ( !this.alreadySavedPages ) {
			this.alreadySavedPages = [];
		}

		const entries = Object.entries( this.ocrDictionary ).filter(
			( [ pageTitle ] ) => !this.alreadySavedPages.includes( pageTitle )
		);
		const totalEntries = entries.length;
		let savedCount = 0;
		const failedPages = [];
		const savedPages = [];
		const deferred = $.Deferred();

		const saveBatch = ( startIndex ) => {
			const batch = entries.slice( startIndex, startIndex + batchSize );
			if ( batch.length === 0 ) {
				// Turn the successfully saved pages not proofread,
				// leaving any failed pages red.
				this.updatePageListStatus( savedPages );

				if ( failedPages.length > 0 ) {
					deferred.reject( failedPages );
				} else {
					this.$events.trigger( 'update-pages-complete' );
					deferred.resolve();
				}
				return;
			}

			let batchPendingSaves = batch.length;

			batch.forEach( ( [ pageTitle, text ] ) => {
				this.getPageText( pageTitle, text ).then( ( pageText ) => this.mwApi.postWithToken( 'csrf', {
					action: 'edit',
					title: pageTitle,
					text: pageText,
					createonly: 1,
					bot: 1,
					format: 'json'
				} ) ).done( () => {
					savedCount++;
					savedPages.push( pageTitle );
					this.alreadySavedPages.push( pageTitle );
					if ( this.feedbackDialog ) {
						this.feedbackDialog.updateSaveProgress( savedCount, totalEntries );
					}
					batchPendingSaves--;
					if ( batchPendingSaves === 0 ) {
						setTimeout( () => {
							saveBatch( startIndex + batchSize );
						}, 1000 );
					}
				} ).fail( () => {
					failedPages.push( pageTitle );
					batchPendingSaves--;
					if ( batchPendingSaves === 0 ) {
						// Process next batch after a short delay
						setTimeout( () => {
							saveBatch( startIndex + batchSize );
						}, 1000 );
					}
				} );
			} );
		};

		// Start saving the first batch
		saveBatch( 0 );

		return deferred.promise();
	}

	/**
	 * Get the title query parameter from a link URL.
	 *
	 * @param {HTMLAnchorElement} pageLink
	 * @return {string|null}
	 */
	getTitleParamFromLink( pageLink ) {
		try {
			const url = new URL( pageLink.href, window.location.href );
			return url.searchParams.get( 'title' );
		} catch ( e ) {
			return null;
		}
	}

	/**
	 * Put the OCR text between the header and footer that a new page gets
	 * from its Index page, as the edit form does.
	 *
	 * @param {string} pageTitle Title of the page to save
	 * @param {string} text OCR text
	 * @return {jQuery.Promise} Resolves with the text to save, or just the
	 *   OCR text if the default content can't be fetched
	 */
	getPageText( pageTitle, text ) {
		return this.mwApi.get( {
			action: 'query',
			prop: 'defaultcontentforpage',
			titles: pageTitle,
			formatversion: 2
		} ).then( ( data ) => {
			const parts = ( data.query.pages[ 0 ].defaultcontentforpage || '' ).match(
				/^(<noinclude>[\s\S]*?<\/noinclude>)[\s\S]*(<noinclude>[\s\S]*?<\/noinclude>)$/
			);
			return parts ? parts[ 1 ] + text + parts[ 2 ] : text;
		}, () => text );
	}

	/**
	 * Live Updates pageList links from "page does not exist" to status to
	 * "not proofread" status by updating CSS classes For failed pages stay red.
	 *
	 * @param {string[]} savedPages Titles of pages that saved successfully
	 */
	updatePageListStatus( savedPages ) {
		if ( !Array.isArray( savedPages ) || savedPages.length === 0 || !this.pagelistContainer ) {
			return;
		}

		const savedPagesMap = Object.create( null );
		let hasSaved = false;
		savedPages.forEach( ( pageTitle ) => {
			const titleObj = mw.Title.newFromText( pageTitle );
			if ( titleObj ) {
				savedPagesMap[ titleObj.getPrefixedDb() ] = titleObj;
				hasSaved = true;
			}
		} );

		if ( !hasSaved ) {
			return;
		}

		const pageLinks = this.pagelistContainer.querySelectorAll( 'a.prp-index-pagelist-page.new' );
		pageLinks.forEach( ( pageLink ) => {
			const titleParam = this.getTitleParamFromLink( pageLink );
			if ( !titleParam ) {
				return;
			}

			const titleObj = savedPagesMap[ titleParam ];
			if ( titleObj ) {
				pageLink.classList.remove( 'new' );
				pageLink.classList.add( 'prp-pagequality-1', 'quality1' );
				pageLink.title = titleObj.getPrefixedText();
				pageLink.href = mw.util.getUrl( titleObj.getPrefixedText() );
			}
		} );
	}

}

module.exports = BulkOcrWidget;
