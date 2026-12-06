create_clock -name clk -period 10.000 [get_ports {clk}]
derive_clock_uncertainty
set_input_delay  -clock clk 2.000 [remove_from_collection [all_inputs] [get_ports {clk}]]
set_output_delay -clock clk 2.000 [all_outputs]
set_false_path -from [get_ports {a0 a1 a2 a3 b0 b1 b2 b3}]
