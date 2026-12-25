require 'xcodeproj'
dir = File.expand_path(ARGV.fetch(0))
project = Xcodeproj::Project.open(Dir[dir+'/*.xcodeproj'].reject{|x| x.end_with?('/Pods.xcodeproj')}.fetch(0))
target = project.targets.find{|t| t.respond_to?(:product_type) && t.product_type=='com.apple.product-type.application'}
abort 'Missing application target' unless target
enabled = File.exist?(dir+'/GoogleService-Info.plist')
group = project.main_group.find_subpath('Optional Game Data',true)
group.files.to_a.each{|file| file.remove_from_project}
target.shell_script_build_phases.select{|p| p.name=='Game diagnostics symbols'}.each(&:remove_from_project)
if enabled
  source = group.new_file(File.join(__dir__,'GameData.mm'))
  target.source_build_phase.add_file_reference(source,true).settings={'COMPILER_FLAGS'=>'-fobjc-arc'}
  unless target.resources_build_phase.files_references.compact.any?{|ref| ref.path.to_s.end_with?('GoogleService-Info.plist')}
    target.resources_build_phase.add_file_reference(group.new_file(dir+'/GoogleService-Info.plist'),true)
  end
  target.build_configurations.each{|cfg|cfg.build_settings['DEBUG_INFORMATION_FORMAT']='dwarf-with-dsym'}
  phase=target.new_shell_script_build_phase('Game diagnostics symbols')
  phase.shell_script=<<~'SCRIPT'
    if [ "$CONFIGURATION" = Release ] && [ "$ACTION" = install ]; then
      "${PODS_ROOT}/FirebaseCrashlytics/run" -gsp "${SCRIPT_INPUT_FILE_3}"
    fi
  SCRIPT
  # Cocos sets PROJECT_DIR to native/engine/ios. Use the actual generated plist (input 3).
  phase.input_paths=['${DWARF_DSYM_FOLDER_PATH}/${DWARF_DSYM_FILE_NAME}',
    '${DWARF_DSYM_FOLDER_PATH}/${DWARF_DSYM_FILE_NAME}/Contents/Resources/DWARF/${TARGET_NAME}',
    '${DWARF_DSYM_FOLDER_PATH}/${DWARF_DSYM_FILE_NAME}/Contents/Info.plist',
    File.join(dir, 'GoogleService-Info.plist'),'$(TARGET_BUILD_DIR)/$(EXECUTABLE_PATH)']
end
project.save
