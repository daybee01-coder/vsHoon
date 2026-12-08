{
	"targets": [
		{
			"target_name": "vshoon_win_ime",
			"sources": [
				"src/vshoon_ime.cc"
			],
			"conditions": [
				["OS=='win'", {
					"libraries": [
						"-limm32.lib",
						"-luser32.lib"
					],
					"msvs_settings": {
						"VCCLCompilerTool": {
							"AdditionalOptions": [
								"/guard:cf",
								"/sdl",
								"/W3"
							]
						},
						"VCLinkerTool": {
							"AdditionalOptions": [
								"/DYNAMICBASE",
								"/guard:cf"
							]
						}
					}
				}]
			]
		}
	]
}
