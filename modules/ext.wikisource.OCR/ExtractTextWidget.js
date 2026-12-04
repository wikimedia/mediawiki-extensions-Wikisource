const LoadingWidget = require( './LoadingWidget.js' ),
	UndoWidget = require( './UndoWidget.js' ),
	OnboardingPopup = require( './OnboardingPopup.js' );

/**
 * @class
 * @constructor
 * @param {OcrTool} ocrTool
 * @param {jQuery} $textbox
 */
function ExtractTextWidget( ocrTool, $textbox ) {
	this.ocrTool = ocrTool;
	this.openseadragonInstance = null;
	this.$textbox = $textbox;

	const extractButton = new OO.ui.ButtonWidget( {
		icon: 'ocr',
		label: mw.message( 'wikisource-ocr-extract-text' ).text(),
		title: mw.message( 'wikisource-ocr-extract-text-title' ).text()
	} );
	extractButton.$icon.addClass( 'ext-wikisource-icon-ocr' );
	extractButton.connect( this, {
		click: 'onClickExtractButton'
	} );

	this.configButton = new OO.ui.PopupButtonWidget( {
		indicator: 'down',
		label: mw.message( 'wikisource-ocr-settings-menu' ).text(),
		invisibleLabel: true,
		$overlay: OO.ui.getDefaultOverlay(),
		popup: {
			anchor: false,
			$content: this.getConfigContent().$element,
			padded: false,
			align: 'force-left'
		}
	} );
	// Replace the build in click handler with our own.
	this.configButton.disconnect( this.configButton, { click: 'onAction' } );
	this.configButton.connect( this, { click: 'onClickConfigButton' } );

	// While the PopupWidget.toggle() closes the popup,
	// the RadioSelectWidget.onDocumentKeyDown() method retains focus on the
	// radio buttons and allows the arrow keys to change the selected engine,
	// even when the popup is closed
	// So, disable the RadioSelect widget when the popup is closed
	this.configButton.popup.connect( this, { closing: () => {
		this.radioSelect.setDisabled( true );
		this.ocrTool.saveConfig();
	} } );
	// Load models' config from the remote API when the popup is opened.
	this.configButton.popup.connect( this, { toggle: ( visible ) => {
		if ( visible ) {
			this.updateMoreOptionsFields();
		}
	} } );

	const config = {
		classes: [ 'ext-wikisource-ExtractTextWidget' ],
		items: [ extractButton, this.configButton ]
	};

	ExtractTextWidget.super.call( this, config );

	this.loadingWidget = new LoadingWidget( this.ocrTool, this.$textbox );
	this.undoWidget = new UndoWidget( this.ocrTool, this.$textbox );

	// Enable and disable the extract button.
	this.ocrTool.connect( extractButton, {
		[ this.ocrTool.events.textExtractStart ]: [ 'setDisabled', true ],
		[ this.ocrTool.events.cancelling ]: [ 'setDisabled', false ],
		[ this.ocrTool.events.textExtracted ]: [ 'setDisabled', false ],
		[ this.ocrTool.events.textExtractEnd ]: [ 'setDisabled', false ]
	} );
	// Handle the returned text.
	this.ocrTool.connect( this, {
		[ this.ocrTool.events.textExtracted ]: 'processOcrResult',
		[ this.ocrTool.events.error ]: 'processOcrResult'
	} );

	OO.ui.mixin.PendingElement.call( this );

	this.onboardingPopup = new OnboardingPopup( this.ocrTool );
	this.$element.append( this.onboardingPopup.$element );
}

OO.inheritClass( ExtractTextWidget, OO.ui.ButtonGroupWidget );
OO.mixinClass( ExtractTextWidget, OO.ui.mixin.PendingElement );

ExtractTextWidget.prototype.getConfigContent = function () {
	const ocrOptions = [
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
	];

	this.moreOptionsFieldset = new OO.ui.FieldsetLayout( {
		classes: [ 'ext-wikisource-ocr-more-options' ]
	} );

	// create fieldset for line detection checkbox
	this.fieldset = new OO.ui.FieldsetLayout( {} );
	this.lineDetectionCheckBox = new OO.ui.CheckboxInputWidget( {
		selected: false
	} );
	this.fieldset.addItems( [
		new OO.ui.FieldLayout( this.lineDetectionCheckBox, { label: mw.msg( 'wikisource-ocr-engine-line-model-checkbox-label' ), align: 'inline' } )
	] );
	this.lineDetectionCheckBox.connect( this, {
		change: 'setLineDetectionModel'
	} );

	this.fieldset.toggle( this.ocrTool.getEngine() === 'transkribus' );
	this.radioSelect = new OO.ui.RadioSelectWidget( {
		classes: [ 'ext-wikisource-ocr-engineradios' ],
		items: ocrOptions
	} );
	const label = new OO.ui.LabelWidget( {
		classes: [ 'ext-wikisource-ocr-engine-label' ],
		label: mw.msg( 'wikisource-ocr-engine' ),
		input: this.radioSelect
	} );
	this.radioSelect.connect( this, {
		choose: 'onEngineChoose'
	} );
	this.radioSelect.selectItemByData( this.ocrTool.getEngine() );

	// The 'Advanced Options' and 'Help' links go together on one line.
	this.advancedLink = new OO.ui.ButtonWidget( {
		label: mw.msg( 'wikisource-ocr-advanced' ),
		title: mw.msg( 'wikisource-ocr-advanced-title' ),
		// If Openseadragon is already initialized, dynamically generate
		// the image. Otherwise, use the default image
		href: this.ocrTool.getUrl( null, false ),
		icon: 'linkExternal',
		classes: [ 'ext-wikisource-ocr-advanced-link' ],
		target: '_base'
	} );
	const helpLink = new OO.ui.ButtonWidget( {
		label: mw.msg( 'wikisource-ocr-help' ),
		invisibleLabel: true,
		href: 'https://www.mediawiki.org/wiki/Special:MyLanguage/Help:Extension:Wikisource/Wikimedia_OCR',
		icon: 'help',
		classes: [ 'ext-wikisource-ocr-help-link' ],
		target: '_base'
	} );
	const $externalLinks = $( '<span>' )
		.addClass( 'ext-wikisource-ocr-external-links' )
		.append( this.advancedLink.$element, helpLink.$element );
	const content = new OO.ui.PanelLayout( {
		padded: false,
		expanded: false,
		classes: [ 'ext-wikisource-ocr-config-panel' ]
	} );
	content.$element.append(
		label.$element,
		this.radioSelect.$element,
		this.fieldset.$element,
		this.moreOptionsFieldset.$element,
		$externalLinks
	);

	return content;
};

/**
 * @private
 * @param {Function} nextCloseAction
 * @return {boolean} Whether to continue or not after calling this.
 */
ExtractTextWidget.prototype.handleOnboardingDisplay = function ( nextCloseAction ) {
	// If the onboarding popup is available and not yet open, open it when
	// clicking the button. The button will need to be clicked again in order to
	// run the OCR (at which point the popup will close and be dismissed forever).
	if ( this.ocrTool.getShowOnboarding() ) {
		if ( this.onboardingPopup.popup.isVisible() ) {
			// If the onboarding popup is already shown, clicking on the config
			// button hides it by simulating clicking "Okay, got it".
			this.onboardingPopup.onPopupButtonClick();
			return true;
		} else {
			// Open the onboarding popup and set the desired behaviour when clicking "Okay, got it."
			this.onboardingPopup.setNextCloseAction( nextCloseAction );
			this.onboardingPopup.popup.toggle( true );
			return false;
		}
	}
	return true;
};

/**
 * Manage changing the current Openseadragon instance. Since the advanced link is a link (and cannot
 * dynamically pull the image URL from Openseadragon), we bind a event handler to reset/set
 * the advanced options link every time Openseadragon is reinitialized (which is required to load
 * an Image eithier by EditInSequence or via userscripts.
 *
 * @param {Object} openseadragonInstance Current instance of Openseadragon being used by the page
 */
ExtractTextWidget.prototype.setOSDInstance = function ( openseadragonInstance ) {
	if ( this.openseadragonInstance !== null ) {
		this.openseadragonInstance.off( 'prp-osd-after-creation', this.resetAdvancedLink.bind( this ) );
	}
	this.openseadragonInstance = openseadragonInstance;
	this.ocrTool.setOSDInstance( this.openseadragonInstance );
	this.openseadragonInstance.on( 'prp-osd-after-creation', this.resetAdvancedLink.bind( this ) );
};

ExtractTextWidget.prototype.resetAdvancedLink = function () {
	this.advancedLink.setHref( this.ocrTool.getUrl( null, false ) );
};

ExtractTextWidget.prototype.onClickConfigButton = function () {
	const popup = this.configButton.popup;
	const onboardingHandled = this.handleOnboardingDisplay( () => {
		popup.toggle();
	} );
	if ( !onboardingHandled ) {
		return;
	}

	// Replicate the behaviour from OO.ui.PopupButtonWidget.prototype.onAction
	this.configButton.popup.toggle();

	// Enable the radio select widget based on popup visibilty
	this.radioSelect.setDisabled( !this.configButton.popup.isVisible() );
	// Focus the radio button on clicking the config button
	// allowing the option to be changed by arrow keys on the keyboard
	this.radioSelect.focus();
};

ExtractTextWidget.prototype.onClickExtractButton = function () {
	const ocrTool = this.ocrTool;
	const onboardingHandled = this.handleOnboardingDisplay( () => {
		ocrTool.extractText();
	} );
	if ( !onboardingHandled ) {
		return;
	}

	// Run OCR.
	this.ocrTool.extractText();
};

/**
 * The API result (either the OCR'd text, or an error message) is processed by
 * this function.
 *
 * @param {string} response The response (either text or error) returned from the API.
 */
ExtractTextWidget.prototype.processOcrResult = function ( response ) {
	if ( response.responseJSON !== undefined && response.responseJSON.error ) {
		mw.notify( mw.msg( 'wikisource-ocr-error', response.responseJSON.error ) );
		return;
	}
	if ( response.text === undefined || response.text.length === 0 ) {
		mw.notify( mw.msg( 'wikisource-ocr-no-text' ) );
		return;
	}
	this.ocrTool.setOldText( this.$textbox.textSelection( 'getContents' ) );
	this.$textbox.textSelection( 'setContents', response.text );
};

/**
 * On changing the selected OCR engine.
 *
 * @param {OO.ui.OptionWidget} item Chosen item.
 * @param {boolean} selected Item is selected.
 */
ExtractTextWidget.prototype.onEngineChoose = function ( item, selected ) {
	if ( selected ) {
		this.ocrTool.setEngine( item.data );
		// enable the checkbox for line detection only if the
		// selected engine is Transkribus
		this.lineDetectionCheckBox.setDisabled( item.data !== 'transkribus' );
		this.fieldset.toggle( item.data === 'transkribus' );

		this.updateMoreOptionsFields();
		// Also update the advanced link's URL.
		this.advancedLink.setHref( this.ocrTool.getUrl( null, false ) );
	}
};

/**
 * On changing the line detection model checkbox selection.
 *
 */
ExtractTextWidget.prototype.setLineDetectionModel = function () {
	if ( this.lineDetectionCheckBox.selected ) {
		this.ocrTool.setLineId( false );
	} else {
		this.ocrTool.setLineId( true );
	}
	// Also update the advanced link's URL.
	this.advancedLink.setHref( this.ocrTool.getUrl( null, false ) );
};

ExtractTextWidget.prototype.setLanguages = function ( items ) {
	const langs = [];
	items.forEach( ( element ) => {
		langs.push( element.data );
	} );
	this.updateOcrTool( langs );
};

ExtractTextWidget.prototype.setModel = function ( item ) {
	this.updateOcrTool( [ item ] );
};

ExtractTextWidget.prototype.updateOcrTool = function ( item ) {
	this.ocrTool.setLangs( item );
	this.advancedLink.setHref( this.ocrTool.getUrl( null, false ) );
};

ExtractTextWidget.prototype.updateMoreOptionsFields = function () {
	const self = this;
	const engine = this.ocrTool.getEngine();
	this.moreOptionsFieldset.clearItems();

	// Show loading message while fetching model config
	const loadingLabel = new OO.ui.LabelWidget( {
		label: mw.msg( 'wikisource-ocr-loading-models' )
	} );
	this.moreOptionsFieldset.addItems( [
		new OO.ui.FieldLayout( loadingLabel, { label: '', align: 'inline' } )
	] );
	this.setPendingElement( this.moreOptionsFieldset.$element );
	this.pushPending();

	// Fetch model config (returns cached data if already loaded)
	this.ocrTool.fetchModelConfig().then( () => {
		self.popPending();
		self.moreOptionsFieldset.clearItems();
		const options = self.getLanguages( engine );
		const fieldLabel = self.setLanguageDropdownLabel( engine );
		const selectedLanguages = self.sortSelectedLangs( engine );

		if ( engine !== 'transkribus' ) {
			self.languageDropdown = new OO.ui.MenuTagMultiselectWidget( {
				options: options
			} );
			self.languageDropdown.connect( self, {
				change: 'setLanguages'
			} );
			self.languageDropdown.setValue( selectedLanguages );
		} else {
			self.languageDropdown = new OO.ui.DropdownInputWidget( {
				options: options
			} );
			self.languageDropdown.connect( self, {
				change: 'setModel'
			} );
			if ( selectedLanguages[ 0 ] !== undefined ) {
				const value = selectedLanguages[ 0 ].data;
				self.languageDropdown.setValue( value );
			}
		}

		const dropdowns = [
			new OO.ui.FieldLayout( self.languageDropdown, { label: fieldLabel, align: 'inline' } )
		];

		self.moreOptionsFieldset.addItems( dropdowns );
	}, () => {
		self.popPending();
		self.moreOptionsFieldset.clearItems();
		const errorMessage = new OO.ui.MessageWidget( {
			type: 'error',
			inline: true,
			label: mw.msg( 'wikisource-ocr-load-languages-error' )
		} );
		self.moreOptionsFieldset.addItems( [
			new OO.ui.FieldLayout( errorMessage, { align: 'top' } )
		] );
	} );
};

ExtractTextWidget.prototype.setLanguageDropdownLabel = function ( engine ) {
	let fieldLabel = mw.msg( 'wikisource-ocr-language-dropdown-label' );
	if ( engine === 'transkribus' ) {
		fieldLabel = mw.msg( 'wikisource-ocr-model-dropdown-label' );
	}
	return fieldLabel;
};

ExtractTextWidget.prototype.getLanguages = function ( engine ) {
	const items = [];
	const engineLanguages = this.ocrTool.allLangs && this.ocrTool.allLangs[ engine ];
	if ( !engineLanguages ) {
		return items;
	}
	for ( const key in engineLanguages ) {
		const data = engineLanguages[ key ];
		items.push( {
			data: key,
			label: data
		} );
	}
	return items;
};

ExtractTextWidget.prototype.sortSelectedLangs = function ( engine ) {
	const selectedLangs = this.ocrTool.getLangs();
	const langs = [];
	const engineLanguages = this.ocrTool.allLangs && this.ocrTool.allLangs[ engine ];
	if ( !engineLanguages ) {
		return langs;
	}
	for ( const langIndex in selectedLangs ) {
		for ( const key in engineLanguages ) {
			if ( key === selectedLangs[ langIndex ] ) {
				langs.push( {
					data: key,
					label: engineLanguages[ key ]
				} );
			}
		}
	}
	return langs;
};

module.exports = ExtractTextWidget;
