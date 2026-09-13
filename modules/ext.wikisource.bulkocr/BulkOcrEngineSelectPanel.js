/**
 * Panel shown before Bulk OCR runs that letting the user choose the OCR engine
 * and the languages or model to use for the whole book.
 *
 * The language widget changes with the engine Google, Tesseract accept
 * several languages, while Transkribus uses a single recognition model. This
 * follows the same behaviour as the single-page OCR tool.
 *
 * See T394130.
 *
 * @param {Object} config
 * @param {string} config.engine Engine selected when the panel opens
 * @param {string[]} config.selectedModels Models selected when the panel opens
 * @class
 * @constructor
 * @extends OO.ui.PanelLayout
 */
function BulkOcrEngineSelectPanel( config ) {
	BulkOcrEngineSelectPanel.super.call( this, {
		padded: true,
		expanded: false,
		classes: [ 'ext-wikisource-bulkocr-engine-panel' ]
	} );

	this.engine = config.engine;
	this.modelsOptions = {};
	this.modelConfigPromise = null;
	this.selectedModels = config.selectedModels || [];

	this.engineSelect = new OO.ui.RadioSelectWidget( {
		items: [
			new OO.ui.RadioOptionWidget( {
				data: 'tesseract',
				label: mw.msg( 'wikisource-ocr-engine-tesseract' )
			} ),
			new OO.ui.RadioOptionWidget( {
				data: 'google',
				label: mw.msg( 'wikisource-ocr-engine-google' )
			} ),
			new OO.ui.RadioOptionWidget( {
				data: 'transkribus',
				label: mw.msg( 'wikisource-ocr-engine-transkribus' )
			} )
		]
	} );
	this.engineSelect.selectItemByData( this.engine );
	this.engineSelect.connect( this, { choose: 'onEngineChoose' } );

	// Holds the language or model widget, rebuilt when the engine changes.
	this.languageFieldset = new OO.ui.FieldsetLayout();

	const developmentWarning = new OO.ui.MessageWidget( {
		type: 'warning',
		label: mw.msg( 'wikisource-bulkocr-active-development-warning' )
	} );

	this.$element.append(
		developmentWarning.$element,
		new OO.ui.LabelWidget( {
			label: mw.msg( 'wikisource-ocr-engine' ),
			input: this.engineSelect
		} ).$element,
		this.engineSelect.$element,
		this.languageFieldset.$element
	);

	this.updateLanguageField();
}
OO.inheritClass( BulkOcrEngineSelectPanel, OO.ui.PanelLayout );

/**
 * Rebuild the language field for the currently selected engine.
 *
 * Transkribus uses one recognition model so a single-value dropdown is shown.
 * The other engines accept several languages at once.
 */
BulkOcrEngineSelectPanel.prototype.updateLanguageField = function () {
	this.languageFieldset.clearItems();
	this.getOptions().then( ( options ) => {
		if ( this.engine === 'transkribus' ) {
			this.languageWidget = new OO.ui.DropdownInputWidget( { options: options } );
			// Transkribus requires a model so fall back to the first available one.
			if ( this.selectedModels[ 0 ] === undefined && options.length > 0 ) {
				this.selectedModels = [ options[ 0 ].data ];
				this.emit( 'selectionChange' );
			}
			if ( this.selectedModels[ 0 ] !== undefined ) {
				this.languageWidget.setValue( this.selectedModels[ 0 ] );
			}
			this.languageWidget.connect( this, { change: 'onModelChange' } );
		} else {
			this.languageWidget = new OO.ui.MenuTagMultiselectWidget( { options: options } );
			this.languageWidget.setValue( this.selectedModels );
			this.languageWidget.connect( this, { change: 'onLanguagesChange' } );
		}

		this.languageFieldset.addItems( [
			new OO.ui.FieldLayout( this.languageWidget, {
				label: this.engine === 'transkribus' ?
					mw.msg( 'wikisource-ocr-model-dropdown-label' ) :
					mw.msg( 'wikisource-ocr-language-dropdown-label' ),
				align: 'top'
			} )
		] );
	} );
};

/**
 * Build the option list for the current engine.
 *
 * @return {jQuery.Promise}
 */
BulkOcrEngineSelectPanel.prototype.getOptions = function () {
	// Return cached data if already fetched
	if ( this.modelsOptions[ this.engine ] ) {
		return $.Deferred().resolve( this.modelsOptions[ this.engine ] ).promise();
	}
	// Return existing promise if fetch is in progress
	if ( this.modelConfigPromise !== null ) {
		return this.modelConfigPromise;
	}
	// Fetch models from the OCR tool API.
	this.modelConfigPromise = $.ajax( {
		url: mw.config.get( 'WikisourceOcrUrl' ) + '/api/models',
		dataType: 'json'
	} ).then( ( data ) => {
		this.modelsOptions = {};
		Object.keys( data ).forEach( ( engine ) => {
			this.modelsOptions[ engine ] = Object.keys( data[ engine ] ).map( ( key ) => ( {
				data: key,
				label: data[ engine ][ key ]
			} ) );
		} );
		return this.modelsOptions[ this.engine ];
	} ).catch( () => {
		// Reset promise so a retry can be attempted on next popup open
		this.modelConfigPromise = null;
		return $.Deferred().reject().promise();
	} );
	return this.modelConfigPromise;
};

/**
 * @param {OO.ui.OptionWidget} item Chosen engine
 * @param {boolean} selected Whether the item is selected
 */
BulkOcrEngineSelectPanel.prototype.onEngineChoose = function ( item, selected ) {
	if ( selected ) {
		this.engine = item.data;
		// The previous selection belongs to the previous engine, so start over.
		this.selectedModels = [];
		this.updateLanguageField();
		this.emit( 'selectionChange' );
	}
};

BulkOcrEngineSelectPanel.prototype.onLanguagesChange = function ( items ) {
	this.selectedModels = items.map( ( item ) => item.data );
	this.emit( 'selectionChange' );
};

/**
 * @param {string} value Chosen model
 */
BulkOcrEngineSelectPanel.prototype.onModelChange = function ( value ) {
	this.langs = value ? [ value ] : [];
	this.emit( 'selectionChange' );
};

/**
 * @return {string} Selected engine
 */
BulkOcrEngineSelectPanel.prototype.getEngine = function () {
	return this.engine;
};

/**
 * @return {string[]} Selected languages or the single model for Transkribus
 */
BulkOcrEngineSelectPanel.prototype.getSelectedModels = function () {
	return this.selectedModels;
};

/**
 * Whether the current selection can be used to run OCR.
 *
 * Transkribus requires a recognition model. The other engines treat languages
 * as optional and detect them automatically when none are given.
 *
 * @return {boolean} True when OCR can be started
 */
BulkOcrEngineSelectPanel.prototype.isSelectionValid = function () {
	if ( this.engine === 'transkribus' ) {
		return this.getSelectedModels().length > 0;
	}
	return true;
};

module.exports = BulkOcrEngineSelectPanel;
