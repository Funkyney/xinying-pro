// Read-only official model_list, 图像生成, 2026-12-07. No account, project,
// material, credentials or generation data. Not proof of a paid live result.
export const officialImageModels20261207 = [
  {
    "model_name": "Nanobanana Pro 稳定版",
    "model_variant": "gemini-3-pro-image:txt2img",
    "agent_schema": {
      "input_slots": [
        {
          "slot": "prompt",
          "type": "text",
          "required": true
        },
        {
          "slot": "image",
          "type": "material",
          "material_type": "image",
          "required": false,
          "max_count": 14
        }
      ],
      "params": {
        "aspect": {
          "type": "enum",
          "options": [
            "1:1",
            "3:2",
            "2:3",
            "3:4",
            "4:3",
            "4:5",
            "5:4",
            "9:16",
            "16:9",
            "21:9"
          ],
          "default": "9:16"
        },
        "resolution": {
          "type": "enum",
          "options": [
            "1K",
            "2K",
            "4K"
          ],
          "default": "1K"
        },
        "generateAudio": {
          "type": "bool",
          "supported": false
        },
        "output_format": {
          "type": "enum",
          "supported": false
        },
        "image_generation_numbers": {
          "type": "enum",
          "supported": false
        },
        "prompt_optimizer": {
          "type": "bool",
          "supported": false
        }
      }
    },
    "function_list": [
      {
        "inner_task_type": "txt2img",
        "inputConfig": {
          "inputMaterialType": [
            "image",
            "text"
          ],
          "videoValidation": null,
          "imageValidation": {
            "is_required": false,
            "maxCount": 14,
            "formats": [
              "jpeg",
              "jpg",
              "png",
              "webp"
            ],
            "minAspectRatio": null,
            "maxAspectRatio": null,
            "ShortSiderange": null,
            "LongSiderange": null,
            "maxSize": 25,
            "minSize": 0
          },
          "audioValidation": null,
          "firstFrameValidation": null,
          "tailFrameValidation": null,
          "textValidation": {
            "is_required": true,
            "maxCount": null
          }
        },
        "outputConfig": {
          "aspectRatioList": {
            "default": "9:16",
            "list": [
              "1:1",
              "3:2",
              "2:3",
              "3:4",
              "4:3",
              "4:5",
              "5:4",
              "9:16",
              "16:9",
              "21:9"
            ]
          },
          "resolutionList": {
            "default": "1K",
            "list": [
              "1K",
              "2K",
              "4K"
            ]
          },
          "durationList": null,
          "generateAudio": {
            "default": false,
            "supported": false
          },
          "toolList": [
            {
              "default": false,
              "supported": false,
              "type": "web_search"
            }
          ],
          "output_format": {
            "default": null,
            "supported": false,
            "list": null
          },
          "image_generation_numbers": {
            "supported": false,
            "default": null,
            "NumbersList": null
          },
          "promptInspiration_dict": {
            "default": null,
            "supported": true
          },
          "prompt_optimizer": {
            "default": null,
            "supported": false
          },
          "text_placeholder": null
        }
      }
    ]
  },
  {
    "model_name": "Nanobanana Pro 实验版",
    "model_variant": "gemini-3-pro-image_is_ai_studio:txt2img",
    "agent_schema": {
      "input_slots": [
        {
          "slot": "prompt",
          "type": "text",
          "required": true
        },
        {
          "slot": "image",
          "type": "material",
          "material_type": "image",
          "required": false,
          "max_count": 14
        }
      ],
      "params": {
        "aspect": {
          "type": "enum",
          "options": [
            "1:1",
            "3:2",
            "2:3",
            "3:4",
            "4:3",
            "4:5",
            "5:4",
            "9:16",
            "16:9",
            "21:9"
          ],
          "default": "9:16"
        },
        "resolution": {
          "type": "enum",
          "options": [
            "1K",
            "2K",
            "4K"
          ],
          "default": "1K"
        },
        "generateAudio": {
          "type": "bool",
          "supported": false
        },
        "output_format": {
          "type": "enum",
          "supported": false
        },
        "image_generation_numbers": {
          "type": "enum",
          "supported": false
        },
        "prompt_optimizer": {
          "type": "bool",
          "supported": false
        }
      }
    },
    "function_list": [
      {
        "inner_task_type": "txt2img",
        "inputConfig": {
          "inputMaterialType": [
            "image",
            "text"
          ],
          "videoValidation": null,
          "imageValidation": {
            "is_required": false,
            "maxCount": 14,
            "formats": [
              "jpeg",
              "jpg",
              "png",
              "webp"
            ],
            "minAspectRatio": null,
            "maxAspectRatio": null,
            "ShortSiderange": null,
            "LongSiderange": null,
            "maxSize": 25,
            "minSize": 0
          },
          "audioValidation": null,
          "firstFrameValidation": null,
          "tailFrameValidation": null,
          "textValidation": {
            "is_required": true,
            "maxCount": null
          }
        },
        "outputConfig": {
          "aspectRatioList": {
            "default": "9:16",
            "list": [
              "1:1",
              "3:2",
              "2:3",
              "3:4",
              "4:3",
              "4:5",
              "5:4",
              "9:16",
              "16:9",
              "21:9"
            ]
          },
          "resolutionList": {
            "default": "1K",
            "list": [
              "1K",
              "2K",
              "4K"
            ]
          },
          "durationList": null,
          "generateAudio": {
            "default": false,
            "supported": false
          },
          "toolList": [
            {
              "default": false,
              "supported": false,
              "type": "web_search"
            }
          ],
          "output_format": {
            "default": null,
            "supported": false,
            "list": null
          },
          "image_generation_numbers": {
            "supported": false,
            "default": null,
            "NumbersList": null
          },
          "promptInspiration_dict": {
            "default": null,
            "supported": true
          },
          "prompt_optimizer": {
            "default": null,
            "supported": false
          },
          "text_placeholder": null
        }
      }
    ]
  },
  {
    "model_name": "Seedream 5.5",
    "model_variant": "doubao-seedream-5-5-261028:txt2img",
    "agent_schema": {
      "input_slots": [
        {
          "slot": "prompt",
          "type": "text",
          "required": true
        },
        {
          "slot": "image",
          "type": "material",
          "material_type": "image",
          "required": false,
          "max_count": 10
        }
      ],
      "params": {
        "aspect": {
          "type": "enum",
          "options": [
            "16:9",
            "4:3",
            "1:1",
            "3:4",
            "9:16",
            "21:9",
            "9:21"
          ],
          "default": "16:9"
        },
        "resolution": {
          "type": "enum",
          "options": [
            "1K",
            "1.5K",
            "2K"
          ],
          "default": "2K"
        },
        "generateAudio": {
          "type": "bool",
          "supported": false
        },
        "output_format": {
          "type": "enum",
          "supported": false
        },
        "background_color": {
          "type": "enum",
          "supported": true,
          "options": [
            "transparent",
            "opaque"
          ],
          "default": "opaque"
        },
        "image_generation_numbers": {
          "type": "enum",
          "supported": false
        },
        "prompt_optimizer": {
          "type": "bool",
          "supported": false
        }
      }
    },
    "function_list": [
      {
        "inner_task_type": "txt2img",
        "inputConfig": {
          "inputMaterialType": [
            "image",
            "text"
          ],
          "videoValidation": null,
          "imageValidation": {
            "is_required": false,
            "maxCount": 10,
            "formats": [
              "jpeg",
              "jpg",
              "png"
            ],
            "minAspectRatio": 0.0625,
            "maxAspectRatio": 16,
            "ShortSiderange": [
              14,
              6000
            ],
            "LongSiderange": [
              14,
              6000
            ],
            "maxSize": 30,
            "minSize": 0
          },
          "audioValidation": null,
          "firstFrameValidation": null,
          "tailFrameValidation": null,
          "textValidation": {
            "is_required": true,
            "maxCount": 0
          }
        },
        "outputConfig": {
          "aspectRatioList": {
            "default": "16:9",
            "list": [
              "16:9",
              "4:3",
              "1:1",
              "3:4",
              "9:16",
              "21:9",
              "9:21"
            ]
          },
          "resolutionList": {
            "default": "2K",
            "list": [
              "1K",
              "1.5K",
              "2K"
            ]
          },
          "durationList": null,
          "generateAudio": {
            "default": false,
            "supported": false
          },
          "toolList": [
            {
              "default": false,
              "supported": false,
              "type": "web_search"
            }
          ],
          "output_format": {
            "default": null,
            "supported": false,
            "list": null
          },
          "background_color": {
            "default": "opaque",
            "list": [
              {
                "name": "含透明通道",
                "value": "transparent"
              },
              {
                "name": "不含透明通道",
                "value": "opaque"
              }
            ],
            "supported": true
          },
          "image_generation_numbers": {
            "supported": false,
            "default": null,
            "NumbersList": null
          },
          "promptInspiration_dict": {
            "default": null,
            "supported": true
          },
          "prompt_optimizer": {
            "default": null,
            "supported": false
          },
          "text_placeholder": null
        }
      }
    ]
  },
  {
    "model_name": "Seedream 5.5(海外版)",
    "model_variant": "dola-seedream-5-5-261028:txt2img",
    "agent_schema": {
      "input_slots": [
        {
          "slot": "prompt",
          "type": "text",
          "required": true
        },
        {
          "slot": "image",
          "type": "material",
          "material_type": "image",
          "required": false,
          "max_count": 10
        }
      ],
      "params": {
        "aspect": {
          "type": "enum",
          "options": [
            "16:9",
            "4:3",
            "1:1",
            "3:4",
            "9:16",
            "21:9",
            "9:21"
          ],
          "default": "16:9"
        },
        "resolution": {
          "type": "enum",
          "options": [
            "1K",
            "1.5K",
            "2K"
          ],
          "default": "2K"
        },
        "generateAudio": {
          "type": "bool",
          "supported": false
        },
        "output_format": {
          "type": "enum",
          "supported": false
        },
        "background_color": {
          "type": "enum",
          "supported": true,
          "options": [
            "transparent",
            "opaque"
          ],
          "default": "opaque"
        },
        "image_generation_numbers": {
          "type": "enum",
          "supported": false
        },
        "prompt_optimizer": {
          "type": "bool",
          "supported": false
        }
      }
    },
    "function_list": [
      {
        "inner_task_type": "txt2img",
        "inputConfig": {
          "inputMaterialType": [
            "image",
            "text"
          ],
          "videoValidation": null,
          "imageValidation": {
            "is_required": false,
            "maxCount": 10,
            "formats": [
              "jpeg",
              "jpg",
              "png"
            ],
            "minAspectRatio": 0.0625,
            "maxAspectRatio": 16,
            "ShortSiderange": [
              14,
              6000
            ],
            "LongSiderange": [
              14,
              6000
            ],
            "maxSize": 30,
            "minSize": 0
          },
          "audioValidation": null,
          "firstFrameValidation": null,
          "tailFrameValidation": null,
          "textValidation": {
            "is_required": true,
            "maxCount": 0
          }
        },
        "outputConfig": {
          "aspectRatioList": {
            "default": "16:9",
            "list": [
              "16:9",
              "4:3",
              "1:1",
              "3:4",
              "9:16",
              "21:9",
              "9:21"
            ]
          },
          "resolutionList": {
            "default": "2K",
            "list": [
              "1K",
              "1.5K",
              "2K"
            ]
          },
          "durationList": null,
          "generateAudio": {
            "default": false,
            "supported": false
          },
          "toolList": [
            {
              "default": false,
              "supported": false,
              "type": "web_search"
            }
          ],
          "output_format": {
            "default": null,
            "supported": false,
            "list": null
          },
          "background_color": {
            "default": "opaque",
            "list": [
              {
                "name": "含透明通道",
                "value": "transparent"
              },
              {
                "name": "不含透明通道",
                "value": "opaque"
              }
            ],
            "supported": true
          },
          "image_generation_numbers": {
            "supported": false,
            "default": null,
            "NumbersList": null
          },
          "promptInspiration_dict": {
            "default": null,
            "supported": true
          },
          "prompt_optimizer": {
            "default": null,
            "supported": false
          },
          "text_placeholder": null
        }
      }
    ]
  },
  {
    "model_name": "Seedream 5.0 Pro",
    "model_variant": "doubao-seedream-5-0-pro-260628:txt2img",
    "agent_schema": {
      "input_slots": [
        {
          "slot": "prompt",
          "type": "text",
          "required": true
        },
        {
          "slot": "image",
          "type": "material",
          "material_type": "image",
          "required": false,
          "max_count": 10
        }
      ],
      "params": {
        "aspect": {
          "type": "enum",
          "options": [
            "16:9",
            "4:3",
            "1:1",
            "3:4",
            "9:16",
            "21:9",
            "9:21"
          ],
          "default": "16:9"
        },
        "resolution": {
          "type": "enum",
          "options": [
            "1K",
            "1.5K",
            "2K"
          ],
          "default": "2K"
        },
        "generateAudio": {
          "type": "bool",
          "supported": false
        },
        "output_format": {
          "type": "enum",
          "supported": false
        },
        "image_generation_numbers": {
          "type": "enum",
          "supported": false
        },
        "prompt_optimizer": {
          "type": "bool",
          "supported": false
        }
      }
    },
    "function_list": [
      {
        "inner_task_type": "txt2img",
        "inputConfig": {
          "inputMaterialType": [
            "image",
            "text"
          ],
          "videoValidation": null,
          "imageValidation": {
            "is_required": false,
            "maxCount": 10,
            "formats": [
              "jpeg",
              "jpg",
              "png"
            ],
            "minAspectRatio": 0.0625,
            "maxAspectRatio": 16,
            "ShortSiderange": [
              14,
              6000
            ],
            "LongSiderange": [
              14,
              6000
            ],
            "maxSize": 30,
            "minSize": 0
          },
          "audioValidation": null,
          "firstFrameValidation": null,
          "tailFrameValidation": null,
          "textValidation": {
            "is_required": true,
            "maxCount": 0
          }
        },
        "outputConfig": {
          "aspectRatioList": {
            "default": "16:9",
            "list": [
              "16:9",
              "4:3",
              "1:1",
              "3:4",
              "9:16",
              "21:9",
              "9:21"
            ]
          },
          "resolutionList": {
            "default": "2K",
            "list": [
              "1K",
              "1.5K",
              "2K"
            ]
          },
          "durationList": null,
          "generateAudio": {
            "default": false,
            "supported": false
          },
          "toolList": [
            {
              "default": false,
              "supported": false,
              "type": "web_search"
            }
          ],
          "output_format": {
            "default": null,
            "supported": false,
            "list": null
          },
          "background_color": {
            "default": "opaque",
            "list": [
              {
                "name": "透明背景",
                "value": "transparent"
              },
              {
                "name": "非透明背景",
                "value": "opaque"
              }
            ],
            "supported": false
          },
          "image_generation_numbers": {
            "supported": false,
            "default": null,
            "NumbersList": null
          },
          "promptInspiration_dict": {
            "default": null,
            "supported": true
          },
          "prompt_optimizer": {
            "default": null,
            "supported": false
          },
          "text_placeholder": null
        }
      }
    ]
  },
  {
    "model_name": "Seedream 5.0 Pro(海外版)",
    "model_variant": "dola-seedream-5-0-pro-260628:txt2img",
    "agent_schema": {
      "input_slots": [
        {
          "slot": "prompt",
          "type": "text",
          "required": true
        },
        {
          "slot": "image",
          "type": "material",
          "material_type": "image",
          "required": false,
          "max_count": 10
        }
      ],
      "params": {
        "aspect": {
          "type": "enum",
          "options": [
            "16:9",
            "4:3",
            "1:1",
            "3:4",
            "9:16",
            "21:9",
            "9:21"
          ],
          "default": "16:9"
        },
        "resolution": {
          "type": "enum",
          "options": [
            "1K",
            "1.5K",
            "2K"
          ],
          "default": "2K"
        },
        "generateAudio": {
          "type": "bool",
          "supported": false
        },
        "output_format": {
          "type": "enum",
          "supported": false
        },
        "image_generation_numbers": {
          "type": "enum",
          "supported": false
        },
        "prompt_optimizer": {
          "type": "bool",
          "supported": false
        }
      }
    },
    "function_list": [
      {
        "inner_task_type": "txt2img",
        "inputConfig": {
          "inputMaterialType": [
            "image",
            "text"
          ],
          "videoValidation": null,
          "imageValidation": {
            "is_required": false,
            "maxCount": 10,
            "formats": [
              "jpeg",
              "jpg",
              "png"
            ],
            "minAspectRatio": 0.0625,
            "maxAspectRatio": 16,
            "ShortSiderange": [
              14,
              6000
            ],
            "LongSiderange": [
              14,
              6000
            ],
            "maxSize": 30,
            "minSize": 0
          },
          "audioValidation": null,
          "firstFrameValidation": null,
          "tailFrameValidation": null,
          "textValidation": {
            "is_required": true,
            "maxCount": 0
          }
        },
        "outputConfig": {
          "aspectRatioList": {
            "default": "16:9",
            "list": [
              "16:9",
              "4:3",
              "1:1",
              "3:4",
              "9:16",
              "21:9",
              "9:21"
            ]
          },
          "resolutionList": {
            "default": "2K",
            "list": [
              "1K",
              "1.5K",
              "2K"
            ]
          },
          "durationList": null,
          "generateAudio": {
            "default": false,
            "supported": false
          },
          "toolList": [
            {
              "default": false,
              "supported": false,
              "type": "web_search"
            }
          ],
          "output_format": {
            "default": null,
            "supported": false,
            "list": null
          },
          "image_generation_numbers": {
            "supported": false,
            "default": null,
            "NumbersList": null
          },
          "promptInspiration_dict": {
            "default": null,
            "supported": true
          },
          "prompt_optimizer": {
            "default": null,
            "supported": false
          },
          "text_placeholder": null
        }
      }
    ]
  },
  {
    "model_name": "Nanobanana 2.1 稳定版",
    "model_variant": "gemini-nano-banana-2.1:txt2img",
    "agent_schema": {
      "input_slots": [
        {
          "slot": "prompt",
          "type": "text",
          "required": true
        },
        {
          "slot": "image",
          "type": "material",
          "material_type": "image",
          "required": false,
          "max_count": 14
        }
      ],
      "params": {
        "aspect": {
          "type": "enum",
          "options": [
            "1:1",
            "3:2",
            "2:3",
            "3:4",
            "4:3",
            "4:5",
            "5:4",
            "9:16",
            "16:9",
            "21:9"
          ],
          "default": "9:16"
        },
        "resolution": {
          "type": "enum",
          "options": [
            "1K",
            "2K",
            "4K"
          ],
          "default": "1K"
        },
        "generateAudio": {
          "type": "bool",
          "supported": false
        },
        "output_format": {
          "type": "enum",
          "supported": false
        },
        "image_generation_numbers": {
          "type": "enum",
          "supported": false
        },
        "prompt_optimizer": {
          "type": "bool",
          "supported": false
        }
      }
    },
    "function_list": [
      {
        "inner_task_type": "txt2img",
        "inputConfig": {
          "inputMaterialType": [
            "image",
            "text"
          ],
          "videoValidation": null,
          "imageValidation": {
            "is_required": false,
            "maxCount": 14,
            "formats": [
              "jpeg",
              "jpg",
              "png",
              "webp"
            ],
            "minAspectRatio": null,
            "maxAspectRatio": null,
            "ShortSiderange": null,
            "LongSiderange": null,
            "maxSize": 25,
            "minSize": null
          },
          "audioValidation": null,
          "firstFrameValidation": null,
          "tailFrameValidation": null,
          "textValidation": {
            "is_required": true,
            "maxCount": null
          }
        },
        "outputConfig": {
          "aspectRatioList": {
            "default": "9:16",
            "list": [
              "1:1",
              "3:2",
              "2:3",
              "3:4",
              "4:3",
              "4:5",
              "5:4",
              "9:16",
              "16:9",
              "21:9"
            ]
          },
          "resolutionList": {
            "default": "1K",
            "list": [
              "1K",
              "2K",
              "4K"
            ]
          },
          "durationList": null,
          "generateAudio": {
            "default": false,
            "supported": false
          },
          "toolList": [
            {
              "default": false,
              "supported": true,
              "type": "web_search"
            }
          ],
          "output_format": {
            "default": null,
            "supported": false,
            "list": null
          },
          "image_generation_numbers": {
            "supported": false,
            "default": null,
            "NumbersList": null
          },
          "promptInspiration_dict": {
            "default": null,
            "supported": true
          },
          "prompt_optimizer": {
            "default": null,
            "supported": false
          },
          "text_placeholder": null
        }
      }
    ]
  },
  {
    "model_name": "Nanobanana 2.1 实验版",
    "model_variant": "gemini-nano-banana-2.1_is_ai_studio:txt2img",
    "agent_schema": {
      "input_slots": [
        {
          "slot": "prompt",
          "type": "text",
          "required": true
        },
        {
          "slot": "image",
          "type": "material",
          "material_type": "image",
          "required": false,
          "max_count": 14
        }
      ],
      "params": {
        "aspect": {
          "type": "enum",
          "options": [
            "1:1",
            "3:2",
            "2:3",
            "3:4",
            "4:3",
            "4:5",
            "5:4",
            "9:16",
            "16:9",
            "21:9"
          ],
          "default": "9:16"
        },
        "resolution": {
          "type": "enum",
          "options": [
            "1K",
            "2K",
            "4K"
          ],
          "default": "1K"
        },
        "generateAudio": {
          "type": "bool",
          "supported": false
        },
        "output_format": {
          "type": "enum",
          "supported": false
        },
        "image_generation_numbers": {
          "type": "enum",
          "supported": false
        },
        "prompt_optimizer": {
          "type": "bool",
          "supported": false
        }
      }
    },
    "function_list": [
      {
        "inner_task_type": "txt2img",
        "inputConfig": {
          "inputMaterialType": [
            "image",
            "text"
          ],
          "videoValidation": null,
          "imageValidation": {
            "is_required": false,
            "maxCount": 14,
            "formats": [
              "jpeg",
              "jpg",
              "png",
              "webp"
            ],
            "minAspectRatio": null,
            "maxAspectRatio": null,
            "ShortSiderange": null,
            "LongSiderange": null,
            "maxSize": 25,
            "minSize": null
          },
          "audioValidation": null,
          "firstFrameValidation": null,
          "tailFrameValidation": null,
          "textValidation": {
            "is_required": true,
            "maxCount": null
          }
        },
        "outputConfig": {
          "aspectRatioList": {
            "default": "9:16",
            "list": [
              "1:1",
              "3:2",
              "2:3",
              "3:4",
              "4:3",
              "4:5",
              "5:4",
              "9:16",
              "16:9",
              "21:9"
            ]
          },
          "resolutionList": {
            "default": "1K",
            "list": [
              "1K",
              "2K",
              "4K"
            ]
          },
          "durationList": null,
          "generateAudio": {
            "default": false,
            "supported": false
          },
          "toolList": [
            {
              "default": false,
              "supported": true,
              "type": "web_search"
            }
          ],
          "output_format": {
            "default": null,
            "supported": false,
            "list": null
          },
          "image_generation_numbers": {
            "supported": false,
            "default": null,
            "NumbersList": null
          },
          "promptInspiration_dict": {
            "default": null,
            "supported": true
          },
          "prompt_optimizer": {
            "default": null,
            "supported": false
          },
          "text_placeholder": null
        }
      }
    ]
  },
  {
    "model_name": "MiniMax H3 Image",
    "model_variant": "MiniMax-H3-Image:txt2img",
    "agent_schema": {
      "input_slots": [
        {
          "slot": "prompt",
          "type": "text",
          "required": true,
          "max_length": 32000
        },
        {
          "slot": "image",
          "type": "material",
          "material_type": "image",
          "required": false,
          "max_count": 16
        }
      ],
      "params": {
        "aspect": {
          "type": "enum",
          "options": [
            "1:1",
            "16:9",
            "9:16",
            "4:3",
            "3:4",
            "3:2",
            "2:3",
            "5:4",
            "4:5",
            "21:9",
            "9:21",
            "auto"
          ],
          "default": "16:9"
        },
        "resolution": {
          "type": "enum",
          "options": [
            "1K",
            "2K",
            "4K"
          ],
          "default": "2K"
        },
        "generateAudio": {
          "type": "bool",
          "supported": false
        },
        "output_format": {
          "type": "enum",
          "supported": false
        },
        "image_generation_numbers": {
          "type": "enum",
          "supported": false
        },
        "prompt_optimizer": {
          "type": "bool",
          "supported": false
        }
      }
    },
    "function_list": [
      {
        "inner_task_type": "txt2img",
        "inputConfig": {
          "inputMaterialType": [
            "image",
            "text"
          ],
          "videoValidation": null,
          "imageValidation": {
            "is_required": false,
            "maxCount": 16,
            "formats": [
              "jpeg",
              "jpg",
              "png",
              "webp"
            ],
            "minAspectRatio": 0.25,
            "maxAspectRatio": 4,
            "ShortSiderange": [
              128,
              8192
            ],
            "LongSiderange": [
              128,
              8192
            ],
            "maxSize": 64,
            "minSize": 0
          },
          "audioValidation": null,
          "firstFrameValidation": null,
          "tailFrameValidation": null,
          "textValidation": {
            "is_required": true,
            "maxCount": 32000
          }
        },
        "outputConfig": {
          "aspectRatioList": {
            "default": "16:9",
            "list": [
              "1:1",
              "16:9",
              "9:16",
              "4:3",
              "3:4",
              "3:2",
              "2:3",
              "5:4",
              "4:5",
              "21:9",
              "9:21",
              "auto"
            ]
          },
          "resolutionList": {
            "default": "2K",
            "list": [
              "1K",
              "2K",
              "4K"
            ]
          },
          "durationList": null,
          "generateAudio": {
            "default": false,
            "supported": false
          },
          "toolList": [
            {
              "default": false,
              "supported": false,
              "type": "web_search"
            }
          ],
          "output_format": {
            "default": null,
            "supported": false,
            "list": null
          },
          "image_generation_numbers": {
            "supported": false,
            "default": null,
            "NumbersList": null
          },
          "promptInspiration_dict": {
            "default": null,
            "supported": true
          },
          "prompt_optimizer": {
            "default": null,
            "supported": false
          },
          "text_placeholder": null
        }
      }
    ]
  },
  {
    "model_name": "GPT Image 2 稳定版",
    "model_variant": "gpt-image-2:txt2img",
    "agent_schema": {
      "input_slots": [
        {
          "slot": "prompt",
          "type": "text",
          "required": true,
          "max_length": 32000
        },
        {
          "slot": "image",
          "type": "material",
          "material_type": "image",
          "required": false,
          "max_count": 16
        }
      ],
      "params": {
        "aspect": {
          "type": "enum",
          "options": [
            "auto",
            "1:1",
            "16:9",
            "9:16",
            "3:2",
            "2:3",
            "4:3",
            "3:4",
            "5:4",
            "4:5",
            "21:9",
            "9:21"
          ],
          "default": "auto"
        },
        "resolution": {
          "type": "enum",
          "options": [
            "2K"
          ],
          "default": "2K"
        },
        "generateAudio": {
          "type": "bool",
          "supported": false
        },
        "output_format": {
          "type": "enum",
          "supported": false
        },
        "image_generation_numbers": {
          "type": "enum",
          "supported": true,
          "options": [
            1,
            2,
            3,
            4
          ],
          "default": 1
        },
        "prompt_optimizer": {
          "type": "bool",
          "supported": false
        }
      }
    },
    "function_list": [
      {
        "inner_task_type": "txt2img",
        "inputConfig": {
          "inputMaterialType": [
            "image",
            "text"
          ],
          "videoValidation": null,
          "imageValidation": {
            "is_required": false,
            "maxCount": 16,
            "formats": [
              "jpeg",
              "jpg",
              "png",
              "webp"
            ],
            "minAspectRatio": null,
            "maxAspectRatio": null,
            "ShortSiderange": [
              -1,
              3840
            ],
            "LongSiderange": [
              -1,
              3840
            ],
            "maxSize": 15,
            "minSize": null
          },
          "audioValidation": null,
          "firstFrameValidation": null,
          "tailFrameValidation": null,
          "textValidation": {
            "is_required": true,
            "maxCount": 32000
          }
        },
        "outputConfig": {
          "aspectRatioList": {
            "default": "auto",
            "list": [
              "auto",
              "1:1",
              "16:9",
              "9:16",
              "3:2",
              "2:3",
              "4:3",
              "3:4",
              "5:4",
              "4:5",
              "21:9",
              "9:21"
            ]
          },
          "resolutionList": {
            "default": "2K",
            "list": [
              "2K"
            ]
          },
          "durationList": null,
          "generateAudio": {
            "default": false,
            "supported": false
          },
          "toolList": [
            {
              "default": false,
              "supported": false,
              "type": "web_search"
            }
          ],
          "output_format": {
            "default": null,
            "supported": false,
            "list": null
          },
          "image_generation_numbers": {
            "supported": true,
            "default": 1,
            "NumbersList": [
              1,
              2,
              3,
              4
            ]
          },
          "promptInspiration_dict": {
            "default": null,
            "supported": true
          },
          "prompt_optimizer": {
            "default": null,
            "supported": false
          },
          "text_placeholder": null
        }
      }
    ]
  },
  {
    "model_name": "GPT Image 2 实验版",
    "model_variant": "gpt-image-2_is_bmc:txt2img",
    "agent_schema": {
      "input_slots": [
        {
          "slot": "prompt",
          "type": "text",
          "required": true,
          "max_length": 32000
        },
        {
          "slot": "image",
          "type": "material",
          "material_type": "image",
          "required": false,
          "max_count": 16
        }
      ],
      "params": {
        "aspect": {
          "type": "enum",
          "options": [
            "auto",
            "1:1",
            "16:9",
            "9:16",
            "3:2",
            "2:3",
            "4:3",
            "3:4",
            "5:4",
            "4:5",
            "21:9",
            "9:21"
          ],
          "default": "auto"
        },
        "resolution": {
          "type": "enum",
          "options": [
            "2K"
          ],
          "default": "2K"
        },
        "generateAudio": {
          "type": "bool",
          "supported": false
        },
        "output_format": {
          "type": "enum",
          "supported": false
        },
        "image_generation_numbers": {
          "type": "enum",
          "supported": true,
          "options": [
            1,
            2,
            3,
            4
          ],
          "default": 1
        },
        "prompt_optimizer": {
          "type": "bool",
          "supported": false
        }
      }
    },
    "function_list": [
      {
        "inner_task_type": "txt2img",
        "inputConfig": {
          "inputMaterialType": [
            "image",
            "text"
          ],
          "videoValidation": null,
          "imageValidation": {
            "is_required": false,
            "maxCount": 16,
            "formats": [
              "jpeg",
              "jpg",
              "png",
              "webp"
            ],
            "minAspectRatio": null,
            "maxAspectRatio": null,
            "ShortSiderange": [
              -1,
              3840
            ],
            "LongSiderange": [
              -1,
              3840
            ],
            "maxSize": 15,
            "minSize": null
          },
          "audioValidation": null,
          "firstFrameValidation": null,
          "tailFrameValidation": null,
          "textValidation": {
            "is_required": true,
            "maxCount": 32000
          }
        },
        "outputConfig": {
          "aspectRatioList": {
            "default": "auto",
            "list": [
              "auto",
              "1:1",
              "16:9",
              "9:16",
              "3:2",
              "2:3",
              "4:3",
              "3:4",
              "5:4",
              "4:5",
              "21:9",
              "9:21"
            ]
          },
          "resolutionList": {
            "default": "2K",
            "list": [
              "2K"
            ]
          },
          "durationList": null,
          "generateAudio": {
            "default": false,
            "supported": false
          },
          "toolList": [
            {
              "default": false,
              "supported": false,
              "type": "web_search"
            }
          ],
          "output_format": {
            "default": null,
            "supported": false,
            "list": null
          },
          "image_generation_numbers": {
            "supported": true,
            "default": 1,
            "NumbersList": [
              1,
              2,
              3,
              4
            ]
          },
          "promptInspiration_dict": {
            "default": null,
            "supported": true
          },
          "prompt_optimizer": {
            "default": null,
            "supported": false
          },
          "text_placeholder": null
        }
      }
    ]
  },
  {
    "model_name": "GPT Image 2.5 Flare",
    "model_variant": "gpt-image-2.5-flare:txt2img",
    "agent_schema": {
      "input_slots": [
        {
          "slot": "prompt",
          "type": "text",
          "required": true,
          "max_length": 32000
        },
        {
          "slot": "image",
          "type": "material",
          "material_type": "image",
          "required": false,
          "max_count": 16
        }
      ],
      "params": {
        "aspect": {
          "type": "enum",
          "options": [
            "auto",
            "1:1",
            "16:9",
            "9:16",
            "3:2",
            "2:3",
            "4:3",
            "3:4",
            "5:4",
            "4:5",
            "21:9",
            "9:21"
          ],
          "default": "auto"
        },
        "resolution": {
          "type": "enum",
          "options": [
            "2K"
          ],
          "default": "2K"
        },
        "generateAudio": {
          "type": "bool",
          "supported": false
        },
        "output_format": {
          "type": "enum",
          "supported": false
        },
        "background_color": {
          "type": "enum",
          "supported": true,
          "options": [
            "transparent",
            "opaque"
          ],
          "default": "opaque"
        },
        "image_generation_numbers": {
          "type": "enum",
          "supported": true,
          "options": [
            1,
            2,
            3,
            4
          ],
          "default": 1
        },
        "prompt_optimizer": {
          "type": "bool",
          "supported": false
        }
      }
    },
    "function_list": [
      {
        "inner_task_type": "txt2img",
        "inputConfig": {
          "inputMaterialType": [
            "image",
            "text"
          ],
          "videoValidation": null,
          "imageValidation": {
            "is_required": false,
            "maxCount": 16,
            "formats": [
              "jpeg",
              "jpg",
              "png",
              "webp"
            ],
            "minAspectRatio": null,
            "maxAspectRatio": null,
            "ShortSiderange": [
              -1,
              3840
            ],
            "LongSiderange": [
              -1,
              3840
            ],
            "maxSize": 15,
            "minSize": null
          },
          "audioValidation": null,
          "firstFrameValidation": null,
          "tailFrameValidation": null,
          "textValidation": {
            "is_required": true,
            "maxCount": 32000
          }
        },
        "outputConfig": {
          "aspectRatioList": {
            "default": "auto",
            "list": [
              "auto",
              "1:1",
              "16:9",
              "9:16",
              "3:2",
              "2:3",
              "4:3",
              "3:4",
              "5:4",
              "4:5",
              "21:9",
              "9:21"
            ]
          },
          "resolutionList": {
            "default": "2K",
            "list": [
              "2K"
            ]
          },
          "durationList": null,
          "generateAudio": {
            "default": false,
            "supported": false
          },
          "toolList": [
            {
              "default": false,
              "supported": false,
              "type": "web_search"
            }
          ],
          "output_format": {
            "default": null,
            "supported": false,
            "list": null
          },
          "background_color": {
            "default": "opaque",
            "list": [
              {
                "name": "含透明通道",
                "value": "transparent"
              },
              {
                "name": "不含透明通道",
                "value": "opaque"
              }
            ],
            "supported": true
          },
          "image_generation_numbers": {
            "supported": true,
            "default": 1,
            "NumbersList": [
              1,
              2,
              3,
              4
            ]
          },
          "promptInspiration_dict": {
            "default": null,
            "supported": true
          },
          "prompt_optimizer": {
            "default": null,
            "supported": false
          },
          "text_placeholder": null
        }
      }
    ]
  },
  {
    "model_name": "GPT Image 2.5 Sunburst",
    "model_variant": "gpt-image-2.5-sunburst:txt2img",
    "agent_schema": {
      "input_slots": [
        {
          "slot": "prompt",
          "type": "text",
          "required": true,
          "max_length": 32000
        },
        {
          "slot": "image",
          "type": "material",
          "material_type": "image",
          "required": false,
          "max_count": 16
        }
      ],
      "params": {
        "aspect": {
          "type": "enum",
          "options": [
            "auto",
            "1:1",
            "16:9",
            "9:16",
            "3:2",
            "2:3",
            "4:3",
            "3:4",
            "5:4",
            "4:5",
            "21:9",
            "9:21"
          ],
          "default": "auto"
        },
        "resolution": {
          "type": "enum",
          "options": [
            "2K"
          ],
          "default": "2K"
        },
        "generateAudio": {
          "type": "bool",
          "supported": false
        },
        "output_format": {
          "type": "enum",
          "supported": false
        },
        "background_color": {
          "type": "enum",
          "supported": true,
          "options": [
            "transparent",
            "opaque"
          ],
          "default": "opaque"
        },
        "image_generation_numbers": {
          "type": "enum",
          "supported": true,
          "options": [
            1,
            2,
            3,
            4
          ],
          "default": 1
        },
        "prompt_optimizer": {
          "type": "bool",
          "supported": false
        }
      }
    },
    "function_list": [
      {
        "inner_task_type": "txt2img",
        "inputConfig": {
          "inputMaterialType": [
            "image",
            "text"
          ],
          "videoValidation": null,
          "imageValidation": {
            "is_required": false,
            "maxCount": 16,
            "formats": [
              "jpeg",
              "jpg",
              "png",
              "webp"
            ],
            "minAspectRatio": null,
            "maxAspectRatio": null,
            "ShortSiderange": [
              -1,
              3840
            ],
            "LongSiderange": [
              -1,
              3840
            ],
            "maxSize": 15,
            "minSize": null
          },
          "audioValidation": null,
          "firstFrameValidation": null,
          "tailFrameValidation": null,
          "textValidation": {
            "is_required": true,
            "maxCount": 32000
          }
        },
        "outputConfig": {
          "aspectRatioList": {
            "default": "auto",
            "list": [
              "auto",
              "1:1",
              "16:9",
              "9:16",
              "3:2",
              "2:3",
              "4:3",
              "3:4",
              "5:4",
              "4:5",
              "21:9",
              "9:21"
            ]
          },
          "resolutionList": {
            "default": "2K",
            "list": [
              "2K"
            ]
          },
          "durationList": null,
          "generateAudio": {
            "default": false,
            "supported": false
          },
          "toolList": [
            {
              "default": false,
              "supported": false,
              "type": "web_search"
            }
          ],
          "output_format": {
            "default": null,
            "supported": false,
            "list": null
          },
          "background_color": {
            "default": "opaque",
            "list": [
              {
                "name": "含透明通道",
                "value": "transparent"
              },
              {
                "name": "不含透明通道",
                "value": "opaque"
              }
            ],
            "supported": true
          },
          "image_generation_numbers": {
            "supported": true,
            "default": 1,
            "NumbersList": [
              1,
              2,
              3,
              4
            ]
          },
          "promptInspiration_dict": {
            "default": null,
            "supported": true
          },
          "prompt_optimizer": {
            "default": null,
            "supported": false
          },
          "text_placeholder": null
        }
      }
    ]
  },
  {
    "model_name": "MidJourney V7",
    "model_variant": "v70:txt2img",
    "agent_schema": {
      "input_slots": [
        {
          "slot": "prompt",
          "type": "text",
          "required": true
        },
        {
          "slot": "image",
          "type": "material",
          "material_type": "image",
          "required": false,
          "max_count": 5
        }
      ],
      "params": {
        "aspect": {
          "type": "enum",
          "options": [
            "1:1",
            "16:9",
            "9:16"
          ],
          "default": "16:9"
        },
        "resolution": {
          "type": "enum",
          "options": [
            "1K"
          ],
          "default": "1K"
        },
        "generateAudio": {
          "type": "bool",
          "supported": false
        },
        "output_format": {
          "type": "enum",
          "supported": false
        },
        "image_generation_numbers": {
          "type": "enum",
          "supported": false
        },
        "prompt_optimizer": {
          "type": "bool",
          "supported": false
        }
      }
    },
    "function_list": [
      {
        "inner_task_type": "txt2img",
        "inputConfig": {
          "inputMaterialType": [
            "image",
            "text"
          ],
          "videoValidation": null,
          "imageValidation": {
            "is_required": false,
            "maxCount": 5,
            "formats": [
              "jpeg",
              "jpg",
              "png",
              "webp"
            ],
            "minAspectRatio": null,
            "maxAspectRatio": null,
            "ShortSiderange": null,
            "LongSiderange": null,
            "maxSize": null,
            "minSize": null
          },
          "audioValidation": null,
          "firstFrameValidation": null,
          "tailFrameValidation": null,
          "textValidation": {
            "is_required": true,
            "maxCount": null
          }
        },
        "outputConfig": {
          "aspectRatioList": {
            "default": "16:9",
            "list": [
              "1:1",
              "16:9",
              "9:16"
            ]
          },
          "resolutionList": {
            "default": "1K",
            "list": [
              "1K"
            ]
          },
          "durationList": null,
          "generateAudio": {
            "default": false,
            "supported": false
          },
          "toolList": [
            {
              "default": false,
              "supported": false,
              "type": "web_search"
            }
          ],
          "output_format": {
            "default": null,
            "supported": false,
            "list": null
          },
          "image_generation_numbers": {
            "supported": false,
            "default": null,
            "NumbersList": null
          },
          "promptInspiration_dict": {
            "default": null,
            "supported": true
          },
          "prompt_optimizer": {
            "default": null,
            "supported": false
          },
          "text_placeholder": null
        }
      }
    ]
  },
  {
    "model_name": "MidJourney V8.1",
    "model_variant": "v81:txt2img",
    "agent_schema": {
      "input_slots": [
        {
          "slot": "prompt",
          "type": "text",
          "required": true
        },
        {
          "slot": "image",
          "type": "material",
          "material_type": "image",
          "required": false,
          "max_count": 5
        }
      ],
      "params": {
        "aspect": {
          "type": "enum",
          "options": [
            "1:1",
            "16:9",
            "9:16"
          ],
          "default": "16:9"
        },
        "resolution": {
          "type": "enum",
          "options": [
            "1K",
            "2K"
          ],
          "default": "1K"
        },
        "generateAudio": {
          "type": "bool",
          "supported": false
        },
        "output_format": {
          "type": "enum",
          "supported": false
        },
        "image_generation_numbers": {
          "type": "enum",
          "supported": false
        },
        "prompt_optimizer": {
          "type": "bool",
          "supported": false
        }
      }
    },
    "function_list": [
      {
        "inner_task_type": "txt2img",
        "inputConfig": {
          "inputMaterialType": [
            "image",
            "text"
          ],
          "videoValidation": null,
          "imageValidation": {
            "is_required": false,
            "maxCount": 5,
            "formats": [
              "jpeg",
              "jpg",
              "png"
            ],
            "minAspectRatio": null,
            "maxAspectRatio": null,
            "ShortSiderange": null,
            "LongSiderange": null,
            "maxSize": null,
            "minSize": null
          },
          "audioValidation": null,
          "firstFrameValidation": null,
          "tailFrameValidation": null,
          "textValidation": {
            "is_required": true,
            "maxCount": 1024
          }
        },
        "outputConfig": {
          "aspectRatioList": {
            "default": "16:9",
            "list": [
              "1:1",
              "16:9",
              "9:16"
            ]
          },
          "resolutionList": {
            "default": "1K",
            "list": [
              "1K",
              "2K"
            ]
          },
          "durationList": null,
          "generateAudio": {
            "default": false,
            "supported": false
          },
          "toolList": [
            {
              "default": false,
              "supported": false,
              "type": "web_search"
            }
          ],
          "output_format": {
            "default": null,
            "supported": false,
            "list": null
          },
          "image_generation_numbers": {
            "supported": false,
            "default": null,
            "NumbersList": null
          },
          "promptInspiration_dict": {
            "default": null,
            "supported": true
          },
          "prompt_optimizer": {
            "default": null,
            "supported": false
          },
          "text_placeholder": null
        }
      }
    ]
  }
];
